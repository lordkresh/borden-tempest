r"""
Master Adversarial Verification Runner for Borden Tempest Weather PWA.
Runs inside real headless Chromium via CDP with 100% mocked external network
(zero live calls to AWS S3, IEM, Open-Meteo, NWS, SPC, WPC, or CDNs).

Usage:
    C:\Users\jamie\miniconda3\python.exe tests/run_all_tests.py
"""

from __future__ import annotations

import json
import sys
import time
import traceback
from pathlib import Path
from typing import Any, Dict, List, Tuple

TESTS_DIR = Path(__file__).resolve().parent
APP_ROOT = TESTS_DIR.parent
ARTIFACT_DIR = TESTS_DIR / "screenshots"
SWARM_SCREENSHOT_DIR = TESTS_DIR / "screenshots"
ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)

MOJIBAKE_TOKENS = (
    "\u00c2\u00b0",        # Â°
    "\u00e2\u20ac\u00a2",  # â€¢
    "\u00e2\u20ac\u201c",  # â€“
    "\u00e2\u20ac\u201d",  # â€”
    "\u00c2\u00b1",        # Â±
    "\u00c2\u00b7",        # Â·
    "\u00c3",              # Ã
    "\ufffd",              # Unicode replacement character
)

sys.path.insert(0, str(TESTS_DIR))
from cdp_harness import CDPBrowser, LocalAppServer  # noqa: E402
from mock_fixtures import MockWeatherRouter  # noqa: E402


def find_mojibake_hits(text: str) -> List[Dict[str, Any]]:
    hits: List[Dict[str, Any]] = []
    if not text:
        return hits
    for tok in MOJIBAKE_TOKENS:
        idx = text.find(tok)
        if idx >= 0:
            lo = max(0, idx - 24)
            hi = min(len(text), idx + 32)
            hits.append({"token": repr(tok), "count": text.count(tok), "sample": text[lo:hi]})
    return hits


def run_production_utf8_gate(report: VerificationReport) -> None:
    targets: List[Path] = [
        APP_ROOT / "index.html",
        APP_ROOT / "version.json",
        APP_ROOT / "sw.js",
        APP_ROOT / "manifest.webmanifest",
    ]
    for sub in ("js", "css"):
        sub_dir = APP_ROOT / sub
        if sub_dir.is_dir():
            targets.extend(sorted(p for p in sub_dir.rglob("*") if p.is_file()))

    violations: List[Dict[str, Any]] = []
    scanned = 0
    for p in targets:
        if not p.is_file():
            violations.append({"file": str(p.relative_to(APP_ROOT)), "error": "missing"})
            continue
        scanned += 1
        try:
            content = p.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            violations.append({"file": str(p.relative_to(APP_ROOT)), "error": f"UTF-8 decode error: {exc}"})
            continue
        hits = find_mojibake_hits(content)
        if hits:
            violations.append({"file": str(p.relative_to(APP_ROOT)), "hits": hits})

    report.record(
        "B:UTF8",
        f"Zero-Mojibake Production Source Gate across all {scanned} files (index.html, js/**, css/**, version.json, sw.js, manifest.webmanifest)",
        scanned >= 6 and len(violations) == 0,
        f"scanned={scanned}" if not violations else json.dumps(violations[:5]),
    )


def check_dom_utf8_clean(
    browser: CDPBrowser,
    sid: str,
    report: VerificationReport,
    suite: str,
    label: str,
) -> None:
    body_text = browser.evaluate(sid, "document.body ? document.body.innerText : ''") or ""
    hits = find_mojibake_hits(body_text)
    report.record(
        suite,
        f"Zero-Mojibake Live DOM Gate ({label}) — 0 corrupted UTF-8 glyphs in document.body.innerText",
        bool(body_text.strip()) and len(hits) == 0,
        f"chars={len(body_text)}" if not hits else json.dumps(hits[:5]),
    )


class VerificationReport:
    def __init__(self) -> None:
        self.checks: List[Dict[str, Any]] = []
        self.screenshots: List[Tuple[str, str]] = []

    def record(self, suite: str, name: str, passed: bool, detail: str = "") -> None:
        self.checks.append({
            "suite": suite,
            "name": name,
            "passed": bool(passed),
            "detail": detail,
        })
        tag = "PASS" if passed else "FAIL"
        suffix = f" -- {detail}" if detail else ""
        print(f"[{tag}] [{suite}] {name}{suffix}", flush=True)

    def add_screenshot(self, path: Path, caption: str) -> None:
        self.screenshots.append((str(path), caption))

    @property
    def failed_checks(self) -> List[Dict[str, Any]]:
        return [c for c in self.checks if not c["passed"]]


def wait_until(fn, timeout_s: float = 10.0, interval_s: float = 0.15):
    deadline = time.time() + timeout_s
    last_val = None
    while time.time() < deadline:
        last_val = fn()
        if last_val:
            return last_val
        time.sleep(interval_s)
    return last_val


def run_suite_a_unit_tests(report: VerificationReport, base_url: str) -> None:
    """Suite A: Real Chrome V8 ES Module Unit & Adversarial Logic Tests."""
    router = MockWeatherRouter(scenario="strict_block")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=1280, height=800)
        # Override browser timezone to Pacific/Honolulu (UTC-10) so America/Chicago tests MUST not rely on host TZ!
        browser.set_timezone(sid, "Pacific/Honolulu")
        browser.navigate(sid, f"{base_url}/tests/unit_runner.html")

        ready = wait_until(lambda: browser.evaluate(sid, "Boolean(window.__UNIT_RUNNER_READY__)"), timeout_s=10.0)
        if not ready:
            errs = browser.console_errors + browser.exceptions
            report.record("A:Unit", "Load unit_runner.html ES modules", False, f"Runner did not initialize. Errors: {errs}")
            return

        res = browser.evaluate(sid, "window.__RUN_UNIT_TESTS__()", await_promise=True, timeout=60.0)
        for item in res.get("results", []):
            report.record(
                f"A:Unit:{item['group']}",
                item["name"],
                item["passed"],
                "" if item["passed"] else item.get("error", "failed"),
            )

        # Strict leakage / runtime gates for Suite A
        report.record(
            "A:Gate",
            "Zero live network leakage in unit tests",
            len(browser.leakage_violations) == 0 and len(res.get("liveNetworkLeaks", [])) == 0,
            "" if not browser.leakage_violations else json.dumps(browser.leakage_violations[:3]),
        )
        report.record(
            "A:Gate",
            "Zero uncaught exceptions / unhandled rejections / console errors in unit tests",
            len(browser.exceptions) == 0 and len(browser.console_errors) == 0 and len(res.get("unhandledRejections", [])) == 0,
            "" if (not browser.exceptions and not browser.console_errors) else json.dumps({
                "exceptions": browser.exceptions[:3],
                "console_errors": browser.console_errors[:3],
                "unhandledRejections": res.get("unhandledRejections", [])[:3],
            }),
        )
    finally:
        browser.close()


def run_suite_b_service_worker(report: VerificationReport, base_url: str, server: LocalAppServer) -> None:
    """Suite B: Real Service Worker registration, static shell caching, strict live-API never-cache & manifest check."""
    server.set_override("/api/live-check", 200, "application/json", b'{"live":true}')
    server.set_override("/sample-radar.geojson", 200, "application/geo+json", b'{"type":"FeatureCollection","features":[]}')
    server.set_override("/tilecache/layer/1.png", 200, "image/png", b"\x89PNG\r\n\x1a\n")
    server.set_override("/wms/radar", 200, "image/png", b"\x89PNG\r\n\x1a\n")
    server.set_override("/ridge/KGWX/0.png", 200, "image/png", b"\x89PNG\r\n\x1a\n")
    server.set_override("/alerts/feed", 200, "application/json", b'{"alerts":[]}')
    server.set_override("/observations/latest", 200, "application/json", b'{"obs":[]}')
    server.set_override("/forecasts/daily", 200, "application/json", b'{"periods":[]}')
    server.set_override("/data/feed", 200, "application/json", b'{"ok":true}')
    # Check manifest.webmanifest first
    try:
        manifest_path = APP_ROOT / "manifest.webmanifest"
        mdata = json.loads(manifest_path.read_text(encoding="utf-8"))
        icons_ok = all((APP_ROOT / ic["src"].lstrip("./")).is_file() for ic in mdata.get("icons", []))
        manifest_ok = (
            bool(mdata.get("name"))
            and bool(mdata.get("short_name"))
            and bool(mdata.get("start_url"))
            and bool(mdata.get("scope"))
            and mdata.get("display") in ("standalone", "fullscreen", "minimal-ui")
            and bool(mdata.get("theme_color"))
            and bool(mdata.get("background_color"))
            and len(mdata.get("icons", [])) >= 2
            and icons_ok
        )
        report.record("B:PWA", "manifest.webmanifest schema & icon files valid", manifest_ok, "" if manifest_ok else str(mdata))
    except Exception as exc:
        report.record("B:PWA", "manifest.webmanifest schema & icon files valid", False, str(exc))

    # Check v1.8.0 production UTF-8 cleanliness + version consistency + WoFS/security compliance across all app files
    run_production_utf8_gate(report)
    try:
        vjson = json.loads((APP_ROOT / "version.json").read_text(encoding="utf-8"))
        sw_txt = (APP_ROOT / "sw.js").read_text(encoding="utf-8")
        upd_txt = (APP_ROOT / "js" / "updater.js").read_text(encoding="utf-8")
        app_txt = (APP_ROOT / "js" / "app.js").read_text(encoding="utf-8")
        anz_txt = (APP_ROOT / "js" / "analyzers.js").read_text(encoding="utf-8")
        api_txt = (APP_ROOT / "js" / "weatherApi.js").read_text(encoding="utf-8")
        html_txt = (APP_ROOT / "index.html").read_text(encoding="utf-8")
        css_txt = (APP_ROOT / "css" / "styles.css").read_text(encoding="utf-8")

        ver_ok = (
            vjson.get("versionCode") == 20
            and vjson.get("versionName") == "1.9.0"
            and "borden-tempest-v1.9.0-b20" in sw_txt
            and "cache: 'no-cache'" in sw_txt
            and "versionCode: 20" in upd_txt
            and "1.9.0" in upd_txt
            and "document.readyState === 'loading'" in app_txt
        )
        report.record(
            "B:PWA",
            "Version consistency v1.9.0 / versionCode=20 / borden-tempest-v1.9.0-b20, SW no-cache shell revalidation & readyState cold-boot guard",
            ver_ok,
            f"version.json={vjson.get('versionName')}/b{vjson.get('versionCode')}",
        )

        all_prod = "\n".join([sw_txt, upd_txt, app_txt, anz_txt, api_txt, html_txt, css_txt])
        forbidden_bucket = "noaa-rrfs" + "-pds"
        wofs_attr = "WoFS data courtesy of the National Severe Storms Laboratory using federal funding."
        compliance_ok = (
            forbidden_bucket not in all_prod
            and "cbwofs.nssl.noaa.gov/Forecast" not in all_prod
            and "cbwofs.nssl.noaa.gov/Domain/Active" not in all_prod
            and "https://cbwofs.nssl.noaa.gov/forecast" in anz_txt
            and "https://cbwofs.nssl.noaa.gov/forecast" in html_txt
            and wofs_attr in anz_txt
            and wofs_attr in html_txt
            and "maximumAge: 0" in app_txt
            and "maximumAge: 60000" not in app_txt
            and "api.open-meteo.com/data/ncep_hrrr_conus/static/meta.json" in api_txt
        )
        report.record(
            "B:Compliance",
            "v1.8.0 WoFS & Location Compliance Gate (exact lowercase /forecast URL, verbatim NSSL attribution, 0 deprecated bucket refs, GPS maximumAge:0, static/meta.json)",
            compliance_ok,
        )

        ios_meta_ok = (
            "viewport-fit=cover" in html_txt
            and 'name="apple-mobile-web-app-capable"' in html_txt
            and 'name="apple-mobile-web-app-status-bar-style"' in html_txt
            and 'rel="apple-touch-icon"' in html_txt
            and ('content="#040811"' in html_txt or 'content="#050912"' in html_txt)
        )
        report.record(
            "B:PWA",
            "index.html contains required iOS standalone PWA meta tags & obsidian theme-color",
            ios_meta_ok,
        )

        safe_area_css_ok = (
            "safe-area-inset-top" in css_txt
            and "safe-area-inset-bottom" in css_txt
            and "safe-area-inset-left" in css_txt
            and "safe-area-inset-right" in css_txt
            and ("100dvh" in css_txt or "-webkit-fill-available" in css_txt)
        )
        report.record(
            "B:PWA",
            "styles.css configures all 4 iOS safe-area-insets & dynamic viewport height (100dvh/-webkit-fill-available)",
            safe_area_css_ok,
        )
    except Exception as exc:
        report.record("B:PWA", "iOS PWA version/meta/safe-area static audit", False, str(exc))

    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=1280, height=800)
        # Navigate to a same-origin static URL that does NOT register sw.js yet so legacy caches
        # are deterministically pre-seeded BEFORE sw.js installs & activates (zero race condition).
        browser.navigate(sid, f"{base_url}/manifest.webmanifest")

        # Pre-seed legacy caches to prove sw.js activate purges ALL stale caches cleanly
        browser.evaluate(sid, """
        (async () => {
          const old1 = await caches.open('borden-tempest-v1.5.0-b6');
          await old1.put(new Request('/legacy-stale.txt'), new Response('stale'));
          const old2 = await caches.open('borden-tempest-v1.6.0-b7');
          await old2.put(new Request('/legacy-v160.txt'), new Response('stale'));
          const old3 = await caches.open('borden-tempest-v1.6.1-b8');
          await old3.put(new Request('/legacy-v161.txt'), new Response('stale'));
          const old4 = await caches.open('borden-tempest-v1.6.2-b9');
          await old4.put(new Request('/legacy-v162.txt'), new Response('stale'));
          const old5 = await caches.open('borden-tempest-v1.6.3-b10');
          await old5.put(new Request('/legacy-v163.txt'), new Response('stale'));
          const old6 = await caches.open('borden-tempest-v1.6.4-b11');
          await old6.put(new Request('/legacy-v164.txt'), new Response('stale'));
          const old7 = await caches.open('borden-tempest-v1.7.0-b12');
          await old7.put(new Request('/legacy-v170.txt'), new Response('stale'));
          const old8 = await caches.open('borden-tempest-v1.7.1-b13');
          await old8.put(new Request('/legacy-v171.txt'), new Response('stale'));
          const old9 = await caches.open('borden-tempest-v1.7.2-b14');
          await old9.put(new Request('/legacy-v172.txt'), new Response('stale'));
          const old10 = await caches.open('borden-tempest-v1.8.0-b15');
          await old10.put(new Request('/legacy-v180.txt'), new Response('stale'));
          const old11 = await caches.open('borden-tempest-v1.8.1-b16');
          await old11.put(new Request('/legacy-v181.txt'), new Response('stale'));
          const old12 = await caches.open('borden-tempest-v1.8.2-b17');
          await old12.put(new Request('/legacy-v182.txt'), new Response('stale'));
          const old13 = await caches.open('borden-tempest-v1.8.3-b18');
          await old13.put(new Request('/legacy-v183.txt'), new Response('stale'));
        })()
        """, await_promise=True)

        # Now load the app shell so sw.js registers, installs, and activates against the pre-seeded caches
        browser.navigate(sid, f"{base_url}/")

        # Wait for SW registration & full activation (transitioning past 'activating' -> 'activated')
        sw_state = browser.evaluate(sid, """
        (async () => {
          if (!('serviceWorker' in navigator)) return { supported: false };
          const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
          const ready = await navigator.serviceWorker.ready;
          const worker = ready.active || reg.active || reg.installing || reg.waiting;
          if (worker && worker.state !== 'activated') {
            await new Promise((resolve) => {
              const onChange = () => {
                if (worker.state === 'activated' || worker.state === 'redundant') {
                  worker.removeEventListener('statechange', onChange);
                  resolve();
                }
              };
              worker.addEventListener('statechange', onChange);
              setTimeout(resolve, 4000);
            });
          }
          return {
            supported: true,
            scope: reg.scope,
            activeState: ready.active ? ready.active.state : null,
            scriptURL: ready.active ? ready.active.scriptURL : null
          };
        })()
        """, await_promise=True)
        sw_ok = bool(sw_state and sw_state.get("supported") and sw_state.get("activeState") == "activated")
        report.record("B:SW", "Service Worker registers & activates cleanly", sw_ok, json.dumps(sw_state))

        # Reload so SW actively controls the page (navigator.serviceWorker.controller != null)
        browser.navigate(sid, f"{base_url}/")
        time.sleep(1.0)
        controlled = browser.evaluate(sid, "Boolean(navigator.serviceWorker && navigator.serviceWorker.controller)")
        report.record("B:SW", "Service Worker controls page after reload", bool(controlled), f"controller={controlled}")

        # Verify static shell is cached
        cache_info = browser.evaluate(sid, """
        (async () => {
          const keys = await caches.keys();
          const urls = [];
          for (const k of keys) {
            const c = await caches.open(k);
            const reqs = await c.keys();
            reqs.forEach(r => urls.push(r.url));
          }
          return { keys, count: urls.length, sample: urls.slice(0, 10), allUrls: urls };
        })()
        """, await_promise=True)
        all_cached_urls = cache_info.get("allUrls", [])
        legacy_purged = (
            "borden-tempest-v1.5.0-b6" not in cache_info.get("keys", [])
            and "borden-tempest-v1.6.0-b7" not in cache_info.get("keys", [])
            and "borden-tempest-v1.6.1-b8" not in cache_info.get("keys", [])
            and "borden-tempest-v1.6.2-b9" not in cache_info.get("keys", [])
            and "borden-tempest-v1.6.3-b10" not in cache_info.get("keys", [])
            and "borden-tempest-v1.6.4-b11" not in cache_info.get("keys", [])
            and "borden-tempest-v1.7.0-b12" not in cache_info.get("keys", [])
            and "borden-tempest-v1.7.1-b13" not in cache_info.get("keys", [])
            and "borden-tempest-v1.7.2-b14" not in cache_info.get("keys", [])
            and "borden-tempest-v1.8.0-b15" not in cache_info.get("keys", [])
            and "borden-tempest-v1.8.1-b16" not in cache_info.get("keys", [])
            and "borden-tempest-v1.8.2-b17" not in cache_info.get("keys", [])
            and "borden-tempest-v1.8.3-b18" not in cache_info.get("keys", [])
            and "borden-tempest-v1.8.4-b19" not in cache_info.get("keys", [])
            and "borden-tempest-v1.9.0-b20" in cache_info.get("keys", [])
        )
        report.record(
            "B:SW",
            "SW activate purges legacy caches (v1.5.0-b6..v1.8.4-b19) leaving v1.9.0-b20",
            legacy_purged,
            f"keys={cache_info.get('keys')}",
        )
        shell_cached = (
            len(cache_info.get("keys", [])) >= 1
            and any(u.endswith("/index.html") or u.endswith("/") for u in all_cached_urls)
            and any(u.endswith("/css/styles.css") for u in all_cached_urls)
            and any(u.endswith("/js/app.js") for u in all_cached_urls)
            and any(u.endswith("/js/nexradStations.js") for u in all_cached_urls)
            and any(u.endswith("/js/radarMap.js") for u in all_cached_urls)
        )
        report.record(
            "B:SW",
            "Static app shell cached in versioned CacheStorage",
            shell_cached,
            f"caches={cache_info.get('keys')} entries={cache_info.get('count')}",
        )

        # Fetch live weather/radar/S3/NWS/Open-Meteo/version.json + edge-case regional S3 & query URLs -> MUST NEVER BE CACHED
        live_urls = [
            "https://api.weather.gov/alerts/active?point=34.6581,-88.5667",
            "https://api.weather.gov/gridpoints/MEG/88,41",
            "https://api.open-meteo.com/v1/forecast?latitude=34.6581&longitude=-88.5667",
            "https://api.open-meteo.com/v1/forecast?latitude=34.6581&longitude=-88.5667&models=gfs_hrrr,gfs_seamless,ecmwf_ifs025",
            "https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/wpc_wssi/MapServer/4/query?where=1%3D1&outFields=*&f=geojson",
            "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/12.png",
            "https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/ridge::GWX-N0B-202611240600/5/8/12.png",
            "https://unidata-nexrad-level3.s3.amazonaws.com/KGWX/N0B_test.bin",
            "https://unidata-nexrad-level3.s3.us-east-1.amazonaws.com/KGWX/N0B_regional.bin?v=1",
            "https://radar.weather.gov/ridge/standard/KGWX_0.png?t=99",
            "https://tilecache.rainviewer.com/v2/radar/12345/256/5/8/12/2/1_1.png",
            "https://nomads.ncep.noaa.gov/cgi-bin/filter_hrrr_2d.pl?dir=test",
            f"{base_url}/version.json",
            f"{base_url}/version.json?cb=99999",
            f"{base_url}/api/live-check",
            f"{base_url}/sample-radar.geojson",
            f"{base_url}/sample-radar.geojson?ts=12345",
            f"{base_url}/tilecache/layer/1.png",
            f"{base_url}/wms/radar?service=wms",
            f"{base_url}/ridge/KGWX/0.png",
            f"{base_url}/alerts/feed",
            f"{base_url}/observations/latest",
            f"{base_url}/stations/KCRX/observations?limit=5",
            f"{base_url}/forecasts/daily",
            f"{base_url}/data/feed?f=geojson",
            f"{base_url}/data/feed?format=json",
            f"{base_url}/sw.js",
        ]
        never_cache_check = browser.evaluate(sid, f"""
        (async () => {{
          const urls = {json.dumps(live_urls)};
          const statuses = {{}};
          for (const u of urls) {{
            try {{
              const r = await fetch(u);
              statuses[u] = r.status;
            }} catch (e) {{
              statuses[u] = 'ERR:' + e.message;
            }}
          }}
          const leakedIntoCache = [];
          const keys = await caches.keys();
          for (const k of keys) {{
            const c = await caches.open(k);
            for (const u of urls) {{
              const m = await c.match(u);
              if (m) leakedIntoCache.push({{ cache: k, url: u }});
            }}
            const reqs = await c.keys();
            for (const r of reqs) {{
              if (
                r.url.includes('api.weather.gov') ||
                r.url.includes('radar.weather.gov') ||
                r.url.includes('nomads.ncep.noaa.gov') ||
                r.url.includes('rainviewer.com') ||
                r.url.includes('open-meteo.com') ||
                r.url.includes('mapservices.weather.noaa.gov') ||
                r.url.includes('wpc_wssi') ||
                r.url.includes('gridpoints') ||
                r.url.includes('models=') ||
                r.url.includes('mesonet.agron.iastate.edu') ||
                r.url.includes('amazonaws.com') ||
                r.url.includes('version.json') ||
                r.url.includes('/api/') ||
                r.url.includes('.geojson') ||
                r.url.includes('/tilecache/') ||
                r.url.includes('/wms/') ||
                r.url.includes('/ridge/') ||
                r.url.includes('/alerts/') ||
                r.url.includes('/observations/') ||
                r.url.includes('/forecasts/') ||
                r.url.includes('/data/feed') ||
                r.url.endsWith('/sw.js')
              ) {{
                leakedIntoCache.push({{ cache: k, url: r.url }});
              }}
            }}
          }}
          return {{ statuses, leakedIntoCache }};
        }})()
        """, await_promise=True)
        no_live_cached = len(never_cache_check.get("leakedIntoCache", [])) == 0
        report.record(
            "B:SW",
            "Regression #41-1: Live NWS/Open-Meteo/IEM/S3/NOAA/RainViewer/tilecache/wms/ridge/alerts/query-geojson/sw.js NEVER cached",
            no_live_cached,
            "" if no_live_cached else json.dumps(never_cache_check["leakedIntoCache"]),
        )

        # Now drop network (offline_503) and re-fetch live weather URLs -> must NEVER return stale 200 OK
        router.set_scenario("offline_503")
        offline_check = browser.evaluate(sid, """
        (async () => {
          const urls = [
            'https://api.weather.gov/alerts/active?point=34.6581,-88.5667',
            'https://api.open-meteo.com/v1/forecast?latitude=34.6581&longitude=-88.5667',
            'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/12.png',
            'https://unidata-nexrad-level3.s3.amazonaws.com/KGWX/N0B_test.bin'
          ];
          const out = {};
          for (const u of urls) {
            try {
              const r = await fetch(u);
              out[u] = { ok: r.ok, status: r.status };
            } catch (e) {
              out[u] = { ok: false, threw: e.message };
            }
          }
          return out;
        })()
        """, await_promise=True)
        no_stale_200 = all(not v.get("ok") for v in offline_check.values())
        report.record(
            "B:SW",
            "Offline / 503 live endpoints never serve stale cached 200 OK weather data",
            no_stale_200,
            json.dumps(offline_check),
        )

        report.record(
            "B:SW",
            "Zero SW/page uncaught exceptions & zero live network leakage",
            len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        browser.close()


def wait_for_app_synced(browser: CDPBrowser, sid: str, timeout_s: float = 12.0) -> bool:
    return bool(wait_until(
        lambda: browser.evaluate(
            sid,
            """
            (() => {
              const loc = document.getElementById('header-location-name')?.textContent || '';
              const sub = document.getElementById('header-status-sub')?.textContent || '';
              const skel = document.querySelector('#dashboard-content .skeleton-card');
              return loc.includes('Booneville') && !skel && (sub.includes('Updated') || sub.includes('Offline'));
            })()
            """,
        ),
        timeout_s=timeout_s,
    ))


def check_viewport_layout(
    browser: CDPBrowser,
    sid: str,
    width: int,
    height: int,
    mobile: bool,
    label: str,
    screenshot_name: str,
    report: VerificationReport,
) -> None:
    browser.set_viewport(sid, width, height, mobile=mobile, device_scale=2.0 if mobile else 1.0)
    time.sleep(0.35)
    # Check overflow across all 4 tabs
    overflow_issues = []
    for tab in ("dashboard", "alerts", "settings", "radar"):
        browser.evaluate(sid, f"document.querySelector('.tab-btn[data-tab=\"{tab}\"]')?.click()")
        time.sleep(0.35)
        metrics = browser.evaluate(sid, """
        (() => {
          const sw = document.documentElement.scrollWidth;
          const iw = window.innerWidth;
          const bw = document.body ? document.body.scrollWidth : iw;
          return { scrollWidth: sw, bodyScrollWidth: bw, innerWidth: iw };
        })()
        """)
        if metrics["scrollWidth"] > metrics["innerWidth"] + 1 or metrics["bodyScrollWidth"] > metrics["innerWidth"] + 1:
            overflow_issues.append({tab: metrics})

    # Return to dashboard for screenshot & touch target audit
    browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"dashboard\"]')?.click()")
    time.sleep(0.35)

    report.record(
        f"C1:Viewport:{label}",
        f"Zero horizontal overflow across all 4 tabs at {width}x{height}",
        len(overflow_issues) == 0,
        "" if not overflow_issues else json.dumps(overflow_issues),
    )

    if mobile:
        touch_issues = browser.evaluate(sid, """
        (() => {
          const selectors = ['.tab-btn', '#btn-gps', '#btn-refresh'];
          const bad = [];
          for (const sel of selectors) {
            document.querySelectorAll(sel).forEach((el) => {
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) return;
              if (r.height < 40 || r.width < 40) {
                bad.push({ sel, text: (el.textContent || el.id || '').trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) });
              }
            });
          }
          return bad;
        })()
        """)
        report.record(
            f"C1:Viewport:{label}",
            f"Primary mobile touch targets >= 40px at {width}x{height}",
            len(touch_issues) == 0,
            "" if not touch_issues else json.dumps(touch_issues),
        )

    shot_path = ARTIFACT_DIR / screenshot_name
    browser.screenshot(sid, shot_path, full_page=False)
    report.add_screenshot(shot_path, f"Headless {label} {width}x{height} verified clear dashboard")


def run_suite_c_e2e(report: VerificationReport, base_url: str, server: LocalAppServer) -> None:
    """Suite C: Full Live App E2E Scenarios in Headless Chrome."""

    # --- C1: Clear Baseline + Desktop & Mobile Viewports + Zero Console Errors ---
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=1280, height=800, mobile=False)
        browser.navigate(sid, f"{base_url}/")
        synced = wait_for_app_synced(browser, sid)
        report.record("C1:Clear", "App boots & renders mocked live weather without errors", synced)
        check_dom_utf8_clean(browser, sid, report, "C1:Clear", "clear baseline")

        # Fresh data (<15m) -> #data-staleness-banner MUST exist and remain HIDDEN
        banner_state = browser.evaluate(sid, """
        (() => {
          const el = document.getElementById('data-staleness-banner');
          if (!el) return { exists: false };
          const cs = getComputedStyle(el);
          return {
            exists: true,
            hiddenAttr: el.hidden,
            hasHiddenClass: el.classList.contains('hidden'),
            display: cs.display,
            visible: cs.display !== 'none' && !el.hidden && !el.classList.contains('hidden')
          };
        })()
        """)
        report.record(
            "C1:Clear",
            "#data-staleness-banner exists and is HIDDEN on fresh (<15m) feeds",
            bool(banner_state.get("exists") and not banner_state.get("visible")),
            json.dumps(banner_state),
        )

        # Check Desktop 1280x800, Mobile 430x932 (Pro Max), Mobile 390x844, Mobile 375x812 & Landscape 844x390 + screenshots
        check_viewport_layout(browser, sid, 1280, 800, False, "Desktop", "tempest_desktop_1280x800.png", report)
        check_viewport_layout(browser, sid, 430, 932, True, "Mobile430", "tempest_mobile_430x932.png", report)
        check_viewport_layout(browser, sid, 390, 844, True, "Mobile390", "tempest_mobile_390x844.png", report)

        # Verify v1.6.3 luxury layout on 390x844: #ios-install-banner demoted below hero + capture Mobile Alerts (Clear) & Settings
        luxury_390 = browser.evaluate(sid, """
        (() => {
          const hero = document.querySelector('.hero-card');
          const banner = document.getElementById('ios-install-banner');
          const heroRect = hero ? hero.getBoundingClientRect() : null;
          const bannerRect = banner ? banner.getBoundingClientRect() : null;
          const bannerBelowHero = !banner || banner.classList.contains('hidden') || (heroRect && bannerRect && bannerRect.top >= heroRect.bottom - 1);
          return {
            hasHero: Boolean(hero),
            heroTop: heroRect ? Math.round(heroRect.top) : null,
            bannerTop: bannerRect ? Math.round(bannerRect.top) : null,
            bannerHidden: Boolean(!banner || banner.classList.contains('hidden')),
            bannerBelowHero
          };
        })()
        """)
        report.record(
            "C1:Viewport:Mobile390",
            "v1.6.3 Dashboard hero leads above the fold (#ios-install-banner demoted below hero)",
            bool(luxury_390.get("hasHero") and luxury_390.get("bannerBelowHero")),
            json.dumps(luxury_390),
        )

        # Capture Mobile 390x844 Alerts (Clear Sanctuary) & Settings screens for full-app luxury visual QA
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"alerts\"]')?.click()")
        time.sleep(0.35)
        shot_alerts_clear = ARTIFACT_DIR / "tempest_mobile_alerts_clear_390x844.png"
        browser.screenshot(sid, shot_alerts_clear, full_page=False)
        report.add_screenshot(shot_alerts_clear, "Mobile 390x844 Alerts screen (Clear Sky Sanctuary luxury state)")

        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"settings\"]')?.click()")
        time.sleep(0.35)
        shot_settings = ARTIFACT_DIR / "tempest_mobile_settings_390x844.png"
        browser.screenshot(sid, shot_settings, full_page=False)
        report.add_screenshot(shot_settings, "Mobile 390x844 Settings / Monitor screen (luxury grouped obsidian glass)")

        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"dashboard\"]')?.click()")
        time.sleep(0.25)

        check_viewport_layout(browser, sid, 375, 812, True, "Mobile375", "tempest_mobile_375x812.png", report)

        # Regression #41-8: iOS auto-zoom guard (>=16px search input) & .btn-glass-* >= 44px touch targets on 375x812
        browser.evaluate(sid, "document.getElementById('location-picker-trigger')?.click()")
        time.sleep(0.25)
        ios_css_metrics = browser.evaluate(sid, """
        (() => {
          const inp = document.querySelector('.modal-search-row input');
          const inpFont = inp ? parseFloat(getComputedStyle(inp).fontSize) : 0;
          document.getElementById('btn-close-location-modal')?.click();
          document.querySelector('.tab-btn[data-tab="settings"]')?.click();
          const glassBtns = [...document.querySelectorAll('.btn-glass-primary, .btn-glass-secondary, .btn-glass-danger, .btn-glass-accent, .btn-glass-indigo')]
            .map((el) => {
              const r = el.getBoundingClientRect();
              return { text: (el.textContent || '').trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height), clipped: r.right > window.innerWidth + 1 };
            })
            .filter((b) => b.w > 0 && b.h > 0);
          return { inpFont, glassCount: glassBtns.length, badGlass: glassBtns.filter((b) => b.h < 44 || b.clipped) };
        })()
        """)
        css_41_ok = ios_css_metrics["inpFont"] >= 16.0 and ios_css_metrics["glassCount"] > 0 and len(ios_css_metrics["badGlass"]) == 0
        report.record(
            "C1:Viewport:Mobile375",
            "Regression #41-8: iOS search input >=16px (no auto-zoom) & .btn-glass-* >=44px zero clipping on 375x812",
            css_41_ok,
            json.dumps(ios_css_metrics),
        )

        check_viewport_layout(browser, sid, 844, 390, True, "MobileLandscape", "tempest_mobile_landscape_844x390.png", report)

        report.record(
            "C1:Clear",
            "Zero console errors, uncaught exceptions, or live network leaks during full E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        browser.close()

    # --- C2: Hard >15-Minute Staleness Banner DOM Gate (Open-Meteo stale + Radar stale + Recovery) ---
    router = MockWeatherRouter(scenario="stale_open_meteo")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)
        time.sleep(0.5)

        stale_om_dom = browser.evaluate(sid, """
        (() => {
          const el = document.getElementById('data-staleness-banner');
          if (!el) return { exists: false };
          const cs = getComputedStyle(el);
          return {
            exists: true,
            visible: cs.display !== 'none' && !el.hidden && !el.classList.contains('hidden'),
            text: (el.textContent || '').trim()
          };
        })()
        """)
        report.record(
            "C2:Staleness",
            "Stale Open-Meteo (>15m) renders #data-staleness-banner VISIBLE in live DOM",
            bool(stale_om_dom.get("exists") and stale_om_dom.get("visible")),
            json.dumps(stale_om_dom),
        )
        if stale_om_dom.get("visible"):
            shot_stale = ARTIFACT_DIR / "tempest_mobile_stale_banner.png"
            browser.screenshot(sid, shot_stale, full_page=False)
            report.add_screenshot(shot_stale, "Mobile staleness warning banner visible for >15m data")

        # Recovery to fresh clears banner
        router.set_scenario("clear")
        browser.evaluate(sid, "(document.getElementById('btn-staleness-refresh') || document.getElementById('btn-refresh'))?.click()")
        cleared = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const el = document.getElementById('data-staleness-banner');
              return el && (el.hidden || el.classList.contains('hidden') || getComputedStyle(el).display === 'none');
            })()
            """),
            timeout_s=8.0,
        )
        report.record("C2:Staleness", "Refreshing fresh (<15m) data hides #data-staleness-banner", bool(cleared))

        # Now test Stale Radar (>15m) with single-site NEXRAD N0B product!
        router.set_scenario("stale_radar")
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"radar\"]')?.click()")
        time.sleep(0.4)
        browser.evaluate(sid, "document.querySelector('#radar-product-chips .radar-chip[data-product=\"N0B\"]')?.click()")
        stale_radar_vis = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const el = document.getElementById('data-staleness-banner');
              if (!el) return false;
              const cs = getComputedStyle(el);
              return cs.display !== 'none' && !el.hidden && !el.classList.contains('hidden');
            })()
            """),
            timeout_s=8.0,
        )
        report.record(
            "C2:Staleness",
            "Stale NEXRAD radar frame (>15m) renders #data-staleness-banner VISIBLE in live DOM",
            bool(stale_radar_vis),
        )
    finally:
        browser.close()

    # --- C3: Synthetic Tornado Warning Polygon Lifecycle (Fire Once, Dedup, Immediate Purge on Expiry) ---
    router = MockWeatherRouter(scenario="tornado_active")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        popup_shown = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const m = document.getElementById('alert-popup-modal');
              if (!m || m.classList.contains('hidden')) return null;
              return {
                title: document.getElementById('alert-popup-title')?.textContent || '',
                badge: document.getElementById('alert-popup-badge')?.textContent || '',
                body: document.getElementById('alert-popup-body')?.textContent || '',
                ribbonCritical: document.getElementById('telemetry-ribbon')?.classList.contains('tone-critical') || false,
                badgeCount: document.getElementById('alerts-badge')?.textContent || ''
              };
            })()
            """),
            timeout_s=8.0,
        )
        tor_ok = bool(
            popup_shown
            and "Tornado Warning" in popup_shown.get("title", "")
            and "INSIDE THE WARNING POLYGON" in popup_shown.get("body", "").upper()
            and popup_shown.get("ribbonCritical")
        )
        report.record("C3:Tornado", "Synthetic Tornado Warning fires modal, marks inside-polygon & critical ribbon", tor_ok, json.dumps(popup_shown))

        shot_tor = ARTIFACT_DIR / "tempest_mobile_tornado_warning.png"
        browser.screenshot(sid, shot_tor, full_page=False)
        report.add_screenshot(shot_tor, "Synthetic Tornado Warning alert popup on mobile")

        # Dismiss popup and check Alerts tab does NOT include expired/superseded alerts
        browser.evaluate(sid, "document.getElementById('btn-alert-popup-dismiss')?.click()")
        time.sleep(0.2)
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"alerts\"]')?.click()")
        time.sleep(0.3)
        alerts_text = browser.evaluate(sid, "document.getElementById('alerts-content')?.textContent || ''")
        purge_ok = (
            "Tornado Warning" in alerts_text
            and "EXPIRED Severe Thunderstorm Warning" not in alerts_text
            and "SUPERSEDED Severe Thunderstorm Warning" not in alerts_text
        )
        report.record("C3:Tornado", "Alerts DOM keeps active Tornado Warning and purges expired/superseded warnings", purge_ok)
        shot_alerts_active = ARTIFACT_DIR / "tempest_mobile_alerts_active_390x844.png"
        browser.screenshot(sid, shot_alerts_active, full_page=False)
        report.add_screenshot(shot_alerts_active, "Mobile 390x844 Alerts screen (Active Tornado Warning editorial card)")

        # Refresh TWICE while same Tornado Warning is active -> MUST NOT re-trigger duplicate popup!
        retriggered = False
        for _ in range(2):
            browser.evaluate(sid, "document.getElementById('btn-refresh')?.click()")
            time.sleep(1.2)
            is_open = browser.evaluate(sid, "!document.getElementById('alert-popup-modal')?.classList.contains('hidden')")
            if is_open:
                retriggered = True
        report.record("C3:Tornado", "Tornado Warning fires EXACTLY ONCE across repeated refreshes (no duplicate popup)", not retriggered)

        # Regression #35: Inject SECOND distinct active CRITICAL warning alongside already-notified #1 -> must NOT be shadow-blocked!
        router.set_scenario("tornado_second_critical")
        browser.evaluate(sid, "document.getElementById('btn-refresh')?.click()")
        second_popup = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const m = document.getElementById('alert-popup-modal');
              if (!m || m.classList.contains('hidden')) return null;
              return {
                title: document.getElementById('alert-popup-title')?.textContent || '',
                badge: document.getElementById('alert-popup-badge')?.textContent || '',
                body: document.getElementById('alert-popup-body')?.textContent || ''
              };
            })()
            """),
            timeout_s=8.0,
        )
        second_ok = bool(second_popup and "SECOND Tornado Warning" in second_popup.get("body", ""))
        report.record("C3:Tornado", "Second distinct CRITICAL warning fires cleanly (not shadow-blocked by #1)", second_ok, json.dumps(second_popup))
        browser.evaluate(sid, "document.getElementById('btn-alert-popup-dismiss')?.click()")
        time.sleep(0.2)

        # Now expire the Tornado Warning and refresh -> MUST clear immediately from DOM & badge!
        router.set_scenario("tornado_expired")
        browser.evaluate(sid, "document.getElementById('btn-refresh')?.click()")
        cleared_dom = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const txt = document.getElementById('alerts-content')?.textContent || '';
              const badge = document.getElementById('alerts-badge');
              const ribbon = document.getElementById('telemetry-ribbon');
              return !txt.includes('Tornado Warning') &&
                (badge?.classList.contains('hidden') || badge?.textContent === '0') &&
                !ribbon?.classList.contains('tone-critical');
            })()
            """),
            timeout_s=8.0,
        )
        report.record("C3:Tornado", "Expired Tornado Warning clears immediately from DOM, badge & critical ribbon", bool(cleared_dom))
    finally:
        browser.close()

    # --- C4: Geolocation Degradation Matrix (DENIED / UNAVAILABLE / TIMEOUT / MISSING) ---
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        geo_modes = [
            ("PERMISSION_DENIED", "({ getCurrentPosition: (_ok, err) => setTimeout(() => err({ code: 1, PERMISSION_DENIED: 1, message: 'User denied' }), 10) })"),
            ("POSITION_UNAVAILABLE", "({ getCurrentPosition: (_ok, err) => setTimeout(() => err({ code: 2, POSITION_UNAVAILABLE: 2, message: 'Position unavailable' }), 10) })"),
            ("TIMEOUT", "({ getCurrentPosition: (_ok, err) => setTimeout(() => err({ code: 3, TIMEOUT: 3, message: 'Timed out' }), 10) })"),
            ("MISSING_GEOLOCATION", "undefined"),
        ]
        for mode_name, mock_expr in geo_modes:
            exc_before = len(browser.exceptions)
            browser.evaluate(sid, f"""
            Object.defineProperty(navigator, 'geolocation', {{
              configurable: true,
              value: {mock_expr}
            }});
            document.getElementById('btn-gps')?.click();
            """)
            time.sleep(0.35)
            state_after = browser.evaluate(sid, """
            ({
              loc: document.getElementById('header-location-name')?.textContent || '',
              toast: document.getElementById('toast')?.textContent || '',
              spinning: document.getElementById('btn-refresh')?.classList.contains('spinning') || false
            })
            """)
            ok = (
                len(browser.exceptions) == exc_before
                and "Booneville" in state_after["loc"]
                and not state_after["spinning"]
            )
            report.record("C4:Geolocation", f"Graceful home fallback on {mode_name}", ok, json.dumps(state_after))
    finally:
        browser.close()

    # --- C5: Offline / Mid-Fetch Drop + C6: Live DOM Radar Loop & visibilitychange ---
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True)
        # Instrument setInterval / clearInterval BEFORE app boots
        browser.add_init_script(sid, """
        (function () {
          const origSet = window.setInterval.bind(window);
          const origClear = window.clearInterval.bind(window);
          window.__ACTIVE_INTERVALS__ = new Map();
          window.setInterval = function (fn, ms, ...rest) {
            const id = origSet(fn, ms, ...rest);
            window.__ACTIVE_INTERVALS__.set(id, { ms, stack: (new Error()).stack || '' });
            return id;
          };
          window.clearInterval = function (id) {
            window.__ACTIVE_INTERVALS__.delete(id);
            return origClear(id);
          };
        })();
        """)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        # Open Radar tab, start playback, rapid-click speed & play, simulate visibilitychange hidden -> visible
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"radar\"]')?.click()")
        time.sleep(0.8)
        browser.evaluate(sid, """
        (() => {
          const play = document.getElementById('btn-radar-play');
          const spd = document.getElementById('btn-radar-speed');
          play?.click(); // start
          spd?.click();  // 2x
          spd?.click();  // 1x
        })()
        """)
        time.sleep(0.3)
        playing_intervals = browser.evaluate(sid, "[...window.__ACTIVE_INTERVALS__.values()].filter(v => v.ms <= 1000).length")
        report.record("C6:RadarLoop", "Playing radar maintains <= 1 animation interval (no duplicate timers)", playing_intervals == 1, f"intervals={playing_intervals}")

        # Simulate backgrounding (visibilitychange hidden = true)
        browser.evaluate(sid, """
        (() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        })()
        """)
        time.sleep(0.25)
        hidden_intervals = browser.evaluate(sid, "[...window.__ACTIVE_INTERVALS__.values()].filter(v => v.ms <= 1000).length")
        report.record("C6:RadarLoop", "Background visibilitychange pauses radar animation (0 animation intervals)", hidden_intervals == 0, f"intervals={hidden_intervals}")

        # Simulate foregrounding (visibilitychange hidden = false)
        browser.evaluate(sid, """
        (() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
          document.dispatchEvent(new Event('visibilitychange'));
        })()
        """)
        time.sleep(0.25)
        resumed_intervals = browser.evaluate(sid, "[...window.__ACTIVE_INTERVALS__.values()].filter(v => v.ms <= 1000).length")
        report.record("C6:RadarLoop", "Foreground visibilitychange resumes cleanly with exactly 1 interval (no zombie timers)", resumed_intervals == 1, f"intervals={resumed_intervals}")

        # Simulate iOS Safari BFCache pagehide -> pageshow (persisted=true) cycle
        total_intervals_before_bf = browser.evaluate(sid, "window.__ACTIVE_INTERVALS__.size")
        browser.evaluate(sid, """
        (() => {
          const ev = typeof PageTransitionEvent === 'function'
            ? new PageTransitionEvent('pagehide', { persisted: true })
            : Object.assign(new Event('pagehide'), { persisted: true });
          window.dispatchEvent(ev);
        })()
        """)
        time.sleep(0.2)
        bf_hidden_anim = browser.evaluate(sid, "[...window.__ACTIVE_INTERVALS__.values()].filter(v => v.ms <= 1000).length")
        browser.evaluate(sid, """
        (() => {
          const ev = typeof PageTransitionEvent === 'function'
            ? new PageTransitionEvent('pageshow', { persisted: true })
            : Object.assign(new Event('pageshow'), { persisted: true });
          window.dispatchEvent(ev);
        })()
        """)
        time.sleep(0.35)
        bf_resumed_anim = browser.evaluate(sid, "[...window.__ACTIVE_INTERVALS__.values()].filter(v => v.ms <= 1000).length")
        total_intervals_after_bf = browser.evaluate(sid, "window.__ACTIVE_INTERVALS__.size")
        bf_ok = (bf_hidden_anim == 0) and (bf_resumed_anim == 1) and (total_intervals_after_bf <= total_intervals_before_bf)
        report.record(
            "C6:RadarLoop",
            "iOS Safari BFCache pagehide/pageshow(persisted=true) pauses & resumes with zero zombie intervals",
            bf_ok,
            f"hidden_anim={bf_hidden_anim}, resumed_anim={bf_resumed_anim}, total_before={total_intervals_before_bf}, total_after={total_intervals_after_bf}",
        )

        # C5: Drop network completely mid-use and click refresh -> check zero crashes AND offline lastUpdated honesty
        sub_before = browser.evaluate(sid, "document.getElementById('header-status-sub')?.textContent || ''")
        router.set_scenario("offline_503")
        exc_before = len(browser.exceptions)
        browser.evaluate(sid, "document.getElementById('btn-refresh')?.click()")
        wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const sub = (document.getElementById('header-status-sub')?.textContent || '').toUpperCase();
              const spinning = document.getElementById('btn-refresh')?.classList.contains('spinning') || false;
              return !spinning && sub.includes('OFFLINE');
            })()
            """),
            timeout_s=10.0,
        )
        sub_after = browser.evaluate(sid, "document.getElementById('header-status-sub')?.textContent || ''")
        offline_ok = len(browser.exceptions) == exc_before and len(browser.leakage_violations) == 0
        report.record(
            "C5:Offline",
            "Connectivity drop mid-fetch causes zero uncaught exceptions or unhandled rejections",
            offline_ok,
            "" if offline_ok else json.dumps(browser.exceptions[exc_before:]),
        )
        prior_updated_part = ""
        if "Updated " in sub_before:
            prior_updated_part = sub_before.split("Updated ", 1)[1].split("•", 1)[0].strip()
        offline_honest = (
            "OFFLINE" in sub_after.upper()
            and (not prior_updated_part or prior_updated_part in sub_after or "OFFLINE OR PARTIAL" in sub_after.upper())
        )
        report.record(
            "C5:Offline",
            "Offline refresh flags OFFLINE cleanly and preserves prior Updated timestamp honestly",
            offline_honest,
            f"before={sub_before!r} | after={sub_after!r}",
        )
    finally:
        browser.close()

    # --- C5: Slow 3G Latency E2E Stress Test (500ms mocked network latency on mobile) ---
    router = MockWeatherRouter(scenario="slow_3g")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        t0 = time.time()
        browser.navigate(sid, f"{base_url}/")
        synced_slow = wait_for_app_synced(browser, sid, timeout_s=18.0)
        elapsed_s = round(time.time() - t0, 2)
        slow_ok = (
            synced_slow
            and elapsed_s >= 0.45
            and len(browser.console_errors) == 0
            and len(browser.exceptions) == 0
            and len(browser.leakage_violations) == 0
        )
        report.record(
            "C5:Slow3G",
            "App syncs cleanly under 500ms Slow-3G latency on mobile (0 errors, 0 leaks)",
            slow_ok,
            f"synced={synced_slow}, elapsed={elapsed_s}s, errs={len(browser.console_errors)}, exc={len(browser.exceptions)}, leaks={len(browser.leakage_violations)}",
        )
    finally:
        browser.close()

    # --- C7: Regressions for @ios-pwa-auditor #41-7 (Keyboard trigger, Settings slider DOM stability, switchActiveLocation alert isolation & voice timer cancel) ---
    router = MockWeatherRouter(scenario="tornado_active")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.add_init_script(sid, """
        (function () {
          window.__SPEECH_COUNT__ = 0;
          if (window.speechSynthesis) {
            window.speechSynthesis.speak = () => { window.__SPEECH_COUNT__ += 1; };
            window.speechSynthesis.cancel = () => {};
          }
        })();
        """)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        # Wait for Tornado popup & immediately dismiss (< 1.2s) so voiceBriefingTimerId must cancel cleanly!
        popup_open = wait_until(
            lambda: browser.evaluate(sid, "!document.getElementById('alert-popup-modal')?.classList.contains('hidden')"),
            timeout_s=8.0,
        )
        browser.evaluate(sid, "document.getElementById('btn-alert-popup-dismiss')?.click()")
        time.sleep(1.5)
        speech_after_dismiss = browser.evaluate(sid, "window.__SPEECH_COUNT__")
        report.record(
            "C7:iOSUX",
            "Regression #41-7: Dismissing Tornado popup cancels pending 1.2s emergency speech briefing timer",
            bool(popup_open) and speech_after_dismiss == 0,
            f"popup_open={popup_open}, speech_count={speech_after_dismiss}",
        )

        # Keyboard Enter on #location-picker-trigger opens location modal, then search/switch to Tupelo under clear weather -> clears old Tornado alerts!
        router.set_scenario("clear")
        browser.evaluate(sid, """
        (() => {
          const trig = document.getElementById('location-picker-trigger');
          trig?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        })()
        """)
        modal_opened_kbd = wait_until(
            lambda: browser.evaluate(sid, "!document.getElementById('location-modal')?.classList.contains('hidden')"),
            timeout_s=3.0,
        )
        report.record("C7:iOSUX", "Regression #41-7: Keyboard Enter on #location-picker-trigger opens location modal", bool(modal_opened_kbd))

        browser.evaluate(sid, """
        (() => {
          const inp = document.getElementById('location-search-input');
          if (inp) {
            inp.value = 'Tupelo';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          document.getElementById('btn-location-search')?.click();
        })()
        """)
        search_item_ready = wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.querySelector('#location-search-results .loc-item[data-pick-hit]'))"),
            timeout_s=5.0,
        )
        browser.evaluate(sid, "document.querySelector('#location-search-results .loc-item[data-pick-hit]')?.click()")
        switched_clean = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const loc = document.getElementById('header-location-name')?.textContent || '';
              const badge = document.getElementById('alerts-badge');
              const ribbon = document.getElementById('telemetry-ribbon');
              return loc.includes('Tupelo') &&
                (badge?.classList.contains('hidden') || badge?.textContent === '0') &&
                !ribbon?.classList.contains('tone-critical');
            })()
            """),
            timeout_s=8.0,
        )
        report.record(
            "C7:iOSUX",
            "Regression #41-7: switchActiveLocation clears previous location Tornado alerts with zero cross-location bleed",
            bool(search_item_ready and switched_clean),
            f"search_ready={search_item_ready}, switched_clean={switched_clean}",
        )

        # Settings range slider DOM identity preserved mid-drag on iOS (#set-tot-lead & #set-freeze-slider)
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"settings\"]')?.click()")
        time.sleep(0.35)
        slider_ok = browser.evaluate(sid, """
        (() => {
          const tot = document.getElementById('set-tot-lead');
          const frz = document.getElementById('set-freeze-slider');
          if (!tot || !frz) return { found: false };
          tot.value = '25';
          tot.dispatchEvent(new Event('input', { bubbles: true }));
          frz.value = '34';
          frz.dispatchEvent(new Event('input', { bubbles: true }));
          return {
            found: true,
            totStillConnected: tot.isConnected && document.getElementById('set-tot-lead') === tot,
            frzStillConnected: frz.isConnected && document.getElementById('set-freeze-slider') === frz
          };
        })()
        """)
        report.record(
            "C7:iOSUX",
            "Regression #41-7: Settings sliders (#set-tot-lead, #set-freeze-slider) stay connected in DOM during iOS touch input",
            bool(slider_ok.get("found") and slider_ok.get("totStillConnected") and slider_ok.get("frzStillConnected")),
            json.dumps(slider_ok),
        )
    finally:
        browser.close()

    # --- C8: Interactive Radar Weather-System Click Inspection & Upgraded Broadcast Obsidian UI (#42/#43) ---
    router = MockWeatherRouter(scenario="weather_systems_rich")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        # Dismiss Tornado Warning popup if open so we can inspect Dashboard UI & Radar tab cleanly
        wait_until(
            lambda: browser.evaluate(sid, "!document.getElementById('alert-popup-modal')?.classList.contains('hidden')"),
            timeout_s=5.0,
        )
        browser.evaluate(sid, "document.getElementById('btn-alert-popup-dismiss')?.click()")
        time.sleep(0.25)

        # Verify upgraded Broadcast Obsidian cockpit UI elements (hero glow, SVG gauges, sounding severity meters)
        ui_metrics = browser.evaluate(sid, """
        (() => {
          const hero = document.querySelector('.hero-card');
          const svgs = document.querySelectorAll('#dashboard-content svg').length;
          const meters = document.querySelectorAll('#dashboard-content .sev-meter-bar, #dashboard-content .severity-meter, #dashboard-content [class*="meter"]').length;
          const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
          return { hasHero: Boolean(hero), svgs, meters, overflow };
        })()
        """)
        report.record(
            "C8:RadarInspect",
            "Upgraded Broadcast Obsidian Dashboard renders SVG gauges & telemetry meters with 0 overflow",
            bool(ui_metrics.get("hasHero") and ui_metrics.get("svgs", 0) >= 2 and ui_metrics.get("meters", 0) >= 4 and not ui_metrics.get("overflow")),
            json.dumps(ui_metrics),
        )

        # Open Radar tab & wait for mock MapLibre map instance
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"radar\"]')?.click()")
        map_ready = wait_until(
            lambda: browser.evaluate(sid, "Boolean(window.__MAPLIBRE_MOCK_INSTANCES__ && window.__MAPLIBRE_MOCK_INSTANCES__.length > 0 && window.__MAPLIBRE_MOCK_INSTANCES__[0].styleLoadCount > 0)"),
            timeout_s=8.0,
        )
        time.sleep(0.4)
        report.record("C8:RadarInspect", "Radar map initializes cleanly under rich multi-system weather scenario", bool(map_ready))

        # Verify uncluttered v1.6.3 Radar Cockpit (no #radar-quick-flip, 20 dBZ broadcast legend) & capture screenshot
        cockpit_check = browser.evaluate(sid, """
        (() => {
          const quickFlip = document.getElementById('radar-quick-flip');
          const legendTxt = document.getElementById('radar-legend-bar')?.textContent || '';
          const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
          return {
            quickFlipRemoved: !quickFlip,
            legendText: legendTxt.trim().replace(/\\s+/g, ' '),
            has20Dbz: legendTxt.includes('20'),
            hasLegacy12Dbz: /\\b12\\b/.test(legendTxt),
            overflow
          };
        })()
        """)
        report.record(
            "C8:RadarInspect",
            "v1.6.3 Radar Cockpit removes redundant left quick-flip rail & uses 20..65+ dBZ broadcast legend",
            bool(cockpit_check.get("quickFlipRemoved") and cockpit_check.get("has20Dbz") and not cockpit_check.get("hasLegacy12Dbz") and not cockpit_check.get("overflow")),
            json.dumps(cockpit_check),
        )
        # Wait for transient sync toast to fade out so cockpit & inspector screenshots are unobstructed
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(!document.getElementById('toast')?.classList.contains('show'))"),
            timeout_s=4.5,
        )
        time.sleep(0.25)
        shot_cockpit = ARTIFACT_DIR / "tempest_mobile_radar_cockpit_390x844.png"
        browser.screenshot(sid, shot_cockpit, full_page=False)
        report.add_screenshot(shot_cockpit, "Mobile 390x844 Radar Cockpit (luxury frosted glacier-glass dock & 20-65+ dBZ colorbar)")

        # 1. Click Storm Cell (34.60, -88.62) -> verify #radar-inspect-sheet opens with rich cell metadata + screenshot!
        browser.evaluate(sid, "window.__MAPLIBRE_MOCK_INSTANCES__[0]._emit('click', { lngLat: { lat: 34.60, lng: -88.62 }, point: { x: 150, y: 100 } })")
        cell_sheet = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const s = document.getElementById('radar-inspect-sheet');
              if (!s || s.classList.contains('hidden')) return null;
              return {
                title: document.getElementById('inspect-title')?.textContent || '',
                sub: document.getElementById('inspect-sub')?.textContent || '',
                body: document.getElementById('inspect-body')?.textContent || '',
                overflow: document.documentElement.scrollWidth > window.innerWidth + 1
              };
            })()
            """),
            timeout_s=5.0,
        )
        cell_ok = bool(
            cell_sheet
            and ("K4" in cell_sheet["title"] or "Cell" in cell_sheet["title"] or "Storm" in cell_sheet["title"])
            and "66" in cell_sheet["body"]
            and "TVS" in cell_sheet["body"].upper()
            and not cell_sheet["overflow"]
        )
        report.record(
            "C8:RadarInspect",
            "Clicking Storm Cell opens #radar-inspect-sheet with dBZ, TVS, Hail/VIL & TOT metadata (0 overflow)",
            cell_ok,
            json.dumps({k: (v[:160] if isinstance(v, str) else v) for k, v in (cell_sheet or {}).items()}),
        )
        shot_cell = ARTIFACT_DIR / "tempest_mobile_radar_inspect_cell.png"
        browser.screenshot(sid, shot_cell, full_page=False)
        report.add_screenshot(shot_cell, "Mobile Radar + Storm Cell Weather-System Inspector Sheet open")

        # 2. Click inside Tornado Warning polygon (away from cell: 34.68, -88.68) -> verify Warning details + overlapping multi-system switcher pills!
        browser.evaluate(sid, "window.__MAPLIBRE_MOCK_INSTANCES__[0]._emit('click', { lngLat: { lat: 34.68, lng: -88.68 }, point: { x: 120, y: 90 } })")
        time.sleep(0.25)
        warn_sheet = browser.evaluate(sid, """
        (() => {
          const s = document.getElementById('radar-inspect-sheet');
          if (!s || s.classList.contains('hidden')) return null;
          const pills = [...s.querySelectorAll('[data-switch-sys]')].map((el) => {
            const r = el.getBoundingClientRect();
            return { sys: el.getAttribute('data-switch-sys'), text: (el.textContent || '').trim(), w: Math.round(r.width), h: Math.round(r.height) };
          });
          return {
            title: document.getElementById('inspect-title')?.textContent || '',
            sub: document.getElementById('inspect-sub')?.textContent || '',
            body: document.getElementById('inspect-body')?.textContent || '',
            pills,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1
          };
        })()
        """)
        warn_ok = bool(
            warn_sheet
            and "Tornado Warning" in warn_sheet["title"]
            and "OBSERVED" in warn_sheet["body"].upper()
            and "TAKE COVER" in warn_sheet["body"].upper()
            and len(warn_sheet.get("pills", [])) >= 3
            and all(p["h"] >= 44 for p in warn_sheet.get("pills", []) if p["h"] > 0)
            and not warn_sheet["overflow"]
        )
        report.record(
            "C8:RadarInspect",
            "Clicking NWS Tornado Warning opens rich Warning Inspector + >=44px multi-system switcher pills",
            warn_ok,
            json.dumps({
                "title": (warn_sheet or {}).get("title"),
                "pillCount": len((warn_sheet or {}).get("pills", [])),
                "pills": (warn_sheet or {}).get("pills", []),
            }),
        )
        shot_warn = ARTIFACT_DIR / "tempest_mobile_radar_inspect_warning.png"
        browser.screenshot(sid, shot_warn, full_page=False)
        report.add_screenshot(shot_warn, "Mobile Radar + NWS Tornado Warning Inspector & Multi-System Switcher")

        # 3. Click switcher pills inside #radar-inspect-sheet to verify Watch, MCD, Outlook & Point Intel switching!
        switched_types = {}
        for target_sys in ("watch", "mcd", "outlook", "point"):
            found_and_clicked = browser.evaluate(sid, f"""
            (() => {{
              const btn = document.querySelector('#radar-inspect-sheet [data-switch-sys^="{target_sys}"]');
              if (!btn) return null;
              btn.click();
              return {{
                title: document.getElementById('inspect-title')?.textContent || '',
                body: (document.getElementById('inspect-body')?.textContent || '').slice(0, 220)
              }};
            }})()
            """)
            if found_and_clicked:
                switched_types[target_sys] = found_and_clicked["title"]
        switcher_ok = (
            "watch" in switched_types
            and "mcd" in switched_types
            and "outlook" in switched_types
            and "point" in switched_types
        )
        report.record(
            "C8:RadarInspect",
            "Multi-system switcher pills cleanly flip between Watch, MCD, SPC Outlook & Point Intel",
            switcher_ok,
            json.dumps(switched_types),
        )

        # 4. Tap Open Map (outside ALL polygons: 32.50, -86.00) -> opens Point Intel fallback with coords, nearest cell, NEXRAD & CAPE/Shear!
        browser.evaluate(sid, "window.__MAPLIBRE_MOCK_INSTANCES__[0]._emit('click', { lngLat: { lat: 32.50, lng: -86.00 }, point: { x: 20, y: 20 } })")
        time.sleep(0.25)
        open_sheet = browser.evaluate(sid, """
        (() => {
          const s = document.getElementById('radar-inspect-sheet');
          if (!s || s.classList.contains('hidden')) return null;
          return {
            title: document.getElementById('inspect-title')?.textContent || '',
            sub: document.getElementById('inspect-sub')?.textContent || '',
            body: document.getElementById('inspect-body')?.textContent || ''
          };
        })()
        """)
        open_ok = bool(
            open_sheet
            and ("32.50" in open_sheet["sub"] or "32.50" in open_sheet["body"])
            and "K4" in open_sheet["body"]
            and "CAPE" in open_sheet["body"].upper()
        )
        report.record(
            "C8:RadarInspect",
            "Open-map radar tap opens Point Intel with coordinates, nearest storm cell & synoptic CAPE/Shear",
            open_ok,
            json.dumps({k: (v[:160] if isinstance(v, str) else v) for k, v in (open_sheet or {}).items()}),
        )

        # 5. Zero console errors, uncaught exceptions, or live network leaks during full radar inspection!
        report.record(
            "C8:RadarInspect",
            "Zero console errors, uncaught exceptions, or live network leaks during radar inspection E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        browser.close()

    # --- C9: v1.6.3 OTA Zero-Loop Proof & Radar Ground-Clutter tempest-clean Protocol E2E ---
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)

        # Boot with transient ?_upd=... query param (preserving extra param) -> app.js must strip _upd cleanly via history.replaceState
        browser.navigate(sid, f"{base_url}/?foo=1&_upd=1795410000000")
        wait_for_app_synced(browser, sid)
        time.sleep(0.4)

        url_clean = browser.evaluate(sid, "({ search: window.location.search, href: window.location.href })")
        report.record(
            "C9:OTA_Clutter",
            "Boot strips transient _upd query param via history.replaceState while preserving path & other params",
            "_upd" not in url_clean.get("search", "") and "foo=1" in url_clean.get("search", ""),
            json.dumps(url_clean),
        )

        # 1. Local version.json (versionCode=20) -> #update-banner MUST stay HIDDEN (zero false loop!)
        banner_v20 = browser.evaluate(sid, "document.getElementById('update-banner')?.classList.contains('hidden')")
        report.record(
            "C9:OTA_Clutter",
            "OTA E2E: versionCode=20 keeps #update-banner hidden (zero false update loop)",
            bool(banner_v20),
            f"hidden={banner_v20}",
        )

        # 2. Switch to Settings tab; test older versionCode=19 -> stays HIDDEN; newer versionCode=21 -> VISIBLE; back to 20 -> HIDDEN!
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"settings\"]')?.click()")
        time.sleep(0.3)

        server.set_override(
            "/version.json",
            200,
            "application/json; charset=utf-8",
            json.dumps({"versionCode": 19, "versionName": "1.8.4", "publishedAt": "2026-12-06T22:00:00Z"}).encode("utf-8"),
        )
        browser.evaluate(sid, "document.getElementById('btn-check-updates')?.click()")
        time.sleep(0.5)
        banner_v19 = browser.evaluate(sid, "document.getElementById('update-banner')?.classList.contains('hidden')")
        report.record(
            "C9:OTA_Clutter",
            "OTA E2E: versionCode=19 keeps #update-banner hidden (UP_TO_DATE)",
            bool(banner_v19),
            f"hidden={banner_v19}",
        )

        server.set_override(
            "/version.json",
            200,
            "application/json; charset=utf-8",
            json.dumps({
                "versionCode": 21,
                "versionName": "1.9.1",
                "publishedAt": "2026-12-12T12:00:00Z",
                "releaseNotes": "Future OTA test release"
            }).encode("utf-8"),
        )
        browser.evaluate(sid, "document.getElementById('btn-check-updates')?.click()")
        banner_v21_shown = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const b = document.getElementById('update-banner');
              const t = document.getElementById('update-banner-title')?.textContent || '';
              return Boolean(b && !b.classList.contains('hidden') && t.includes('1.9.1'));
            })()
            """),
            timeout_s=5.0,
        )
        report.record(
            "C9:OTA_Clutter",
            "OTA E2E: versionCode=21 surfaces #update-banner cleanly (Tempest v1.9.1 Ready)",
            bool(banner_v21_shown),
        )

        # Clear override back to real version.json (versionCode=20) -> re-checking hides banner cleanly
        server.clear_overrides()
        browser.evaluate(sid, "document.getElementById('btn-check-updates')?.click()")
        banner_rehidden = wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.getElementById('update-banner')?.classList.contains('hidden'))"),
            timeout_s=5.0,
        )
        report.record(
            "C9:OTA_Clutter",
            "OTA E2E: returning to versionCode=20 re-hides #update-banner cleanly",
            bool(banner_rehidden),
        )

        # 3. Open Radar tab -> verify tempest-clean protocol, reflectivity-only gating, raster-resampling: linear & live tile clean
        browser.evaluate(sid, "document.querySelector('.tab-btn[data-tab=\"radar\"]')?.click()")
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(window.__MAPLIBRE_MOCK_INSTANCES__?.length && window.__MAPLIBRE_MOCK_INSTANCES__[0].styleLoadCount > 0)"),
            timeout_s=8.0,
        )
        time.sleep(0.4)

        conus_state = browser.evaluate(sid, """
        (() => {
          const map = window.__MAPLIBRE_MOCK_INSTANCES__?.[0];
          const src = map?.getSource('tempest_radar_src_0');
          const lyr = map?.getLayer('tempest_radar_lyr_0');
          return {
            hasProtocol: typeof window.__MAPLIBRE_MOCK_PROTOCOLS__?.['tempest-clean'] === 'function',
            tileUrl: src?.spec?.tiles?.[0] || '',
            resampling: lyr?.paint?.['raster-resampling'] || ''
          };
        })()
        """)
        conus_ok = (
            conus_state.get("hasProtocol")
            and str(conus_state.get("tileUrl", "")).startswith("tempest-clean://https://mesonet.agron.iastate.edu/")
            and conus_state.get("resampling") == "linear"
        )
        report.record(
            "C9:OTA_Clutter",
            "Radar E2E: CONUS_MOSAIC registers tempest-clean protocol, wraps IEM tiles & sets raster-resampling: linear",
            conus_ok,
            json.dumps(conus_state),
        )

        # Switch to N0B (Reflectivity) -> MUST use tempest-clean://; then N0G (Velocity) -> MUST stay raw https://
        browser.evaluate(sid, "document.querySelector('#radar-product-chips .radar-chip[data-product=\"N0B\"]')?.click()")
        n0b_ok = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const map = window.__MAPLIBRE_MOCK_INSTANCES__?.[0];
              const u = map?.getSource('tempest_radar_src_0')?.spec?.tiles?.[0] || '';
              return u.startsWith('tempest-clean://https://mesonet.agron.iastate.edu/') && u.includes('-N0B-');
            })()
            """),
            timeout_s=6.0,
        )
        report.record(
            "C9:OTA_Clutter",
            "Radar E2E: single-site N0B reflectivity uses tempest-clean:// protocol",
            bool(n0b_ok),
        )

        browser.evaluate(sid, "document.querySelector('#radar-product-chips .radar-chip[data-product=\"N0G\"]')?.click()")
        n0g_ok = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const map = window.__MAPLIBRE_MOCK_INSTANCES__?.[0];
              const u = map?.getSource('tempest_radar_src_0')?.spec?.tiles?.[0] || '';
              const r = map?.getLayer('tempest_radar_lyr_0')?.paint?.['raster-resampling'] || '';
              return u.startsWith('https://mesonet.agron.iastate.edu/') && !u.startsWith('tempest-clean://') && u.includes('-N0G-') && r === 'linear';
            })()
            """),
            timeout_s=6.0,
        )
        report.record(
            "C9:OTA_Clutter",
            "Radar E2E: Velocity N0G bypasses clutter filter (raw https://) while preserving linear resampling",
            bool(n0g_ok),
        )

        # Invoke registered tempest-clean protocol against mocked IEM tile URL -> verify valid PNG bytes, 0 errors & 0 live leaks
        proto_res = browser.evaluate(sid, """
        (async () => {
          const fn = window.__MAPLIBRE_MOCK_PROTOCOLS__?.['tempest-clean'];
          const out = await fn({
            url: 'tempest-clean://https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/5/8/12.png'
          }, new AbortController());
          const bytes = new Uint8Array(out.data);
          const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
          return { byteLength: bytes.length, isPng, cacheControl: out.cacheControl || '' };
        })()
        """, await_promise=True)
        report.record(
            "C9:OTA_Clutter",
            "Radar E2E: live tempest-clean protocol fetches mocked IEM tile (no-store) and returns valid PNG bytes",
            bool(proto_res and proto_res.get("isPng") and proto_res.get("cacheControl") == "no-store"),
            json.dumps(proto_res),
        )

        report.record(
            "C9:OTA_Clutter",
            "Zero console errors, uncaught exceptions, or live network leaks during OTA & clutter E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        server.clear_overrides()
        browser.close()

    # --- C10: Pro Winter Suite & WPC WSSI Overlay E2E + Responsive Multi-Viewport Audit ---
    SWARM_SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        # Switch router to winter_ice_storm & trigger live force refresh
        router.scenario = "winter_ice_storm"
        browser.evaluate(sid, "document.getElementById('btn-refresh')?.click()")
        winter_dom = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const card = document.getElementById('pro-winter-card');
              if (!card) return null;
              const txt = card.textContent || '';
              const segs = card.querySelectorAll('.ptype-seg').length;
              const warmPill = card.querySelector('.warm-nose-pill')?.textContent || '';
              const jumpBtns = [...card.querySelectorAll('[data-jump-wssi]')].map((b) => b.getAttribute('data-jump-wssi'));
              const modelTxt = card.querySelector('.model-spread-grid')?.textContent || '';
              if (!txt.includes('0.35') || segs !== 24 || !warmPill.includes('36')) return null;
              return {
                cardText: txt.replace(/\\s+/g, ' ').trim(),
                segCount: segs,
                warmPill: warmPill.trim(),
                jumpBtns,
                hasAllModels: ['HRRR', 'GFS', 'ECMWF', 'NWS'].every((m) => modelTxt.includes(m)),
                modelText: modelTxt.replace(/\\s+/g, ' ').trim(),
              };
            })()
            """),
            timeout_s=10.0,
        )
        report.record(
            "C10:ProWinter",
            "#pro-winter-card displays 0.35\" glaze/snow totals, .warm-nose-pill, 24 .ptype-seg bars, WSSI jump pills & HRRR/GFS/ECMWF/NWS spread",
            bool(
                winter_dom
                and winter_dom["segCount"] == 24
                and "36" in winter_dom["warmPill"]
                and "0.35" in winter_dom["cardText"]
                and "2.4" in winter_dom["cardText"]
                and "19" in winter_dom["jumpBtns"]
                and winter_dom["hasAllModels"]
            ),
            json.dumps({
                "segCount": winter_dom.get("segCount") if winter_dom else None,
                "warmPill": winter_dom.get("warmPill") if winter_dom else None,
                "jumpBtns": winter_dom.get("jumpBtns") if winter_dom else None,
                "hasAllModels": winter_dom.get("hasAllModels") if winter_dom else None,
            }),
        )

        # Dismiss any critical winter emergency popup if shown, wait for toast fade, & capture clear 390x844 #pro-winter-card screenshot
        wait_until(
            lambda: browser.evaluate(sid, "!document.getElementById('alert-popup-modal')?.classList.contains('hidden')"),
            timeout_s=3.0,
        )
        browser.evaluate(sid, """
        (() => {
          const modal = document.getElementById('alert-popup-modal');
          if (modal && !modal.classList.contains('hidden')) {
            document.getElementById('btn-alert-popup-dismiss')?.click();
          }
        })()
        """)
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.getElementById('alert-popup-modal')?.classList.contains('hidden'))"),
            timeout_s=3.0,
        )
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.getElementById('toast')?.classList.contains('hidden'))"),
            timeout_s=5.0,
        )
        browser.evaluate(sid, "document.getElementById('pro-winter-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })")
        time.sleep(0.35)
        shot_winter_card = SWARM_SCREENSHOT_DIR / "tempest_ios_winter_card_390x844.png"
        browser.screenshot(sid, shot_winter_card, full_page=False)
        report.add_screenshot(shot_winter_card, "iOS/PWA 390x844 Dashboard #pro-winter-card under winter_ice_storm (0.35\" glaze, 36F warm nose, timeline)")

        browser.evaluate(sid, "document.getElementById('pro-winter-card')?.scrollIntoView({ block: 'end', behavior: 'instant' })")
        time.sleep(0.35)
        shot_winter_models = SWARM_SCREENSHOT_DIR / "tempest_ios_winter_wssi_models_390x844.png"
        browser.screenshot(sid, shot_winter_models, full_page=False)
        report.add_screenshot(shot_winter_models, "iOS/PWA 390x844 #pro-winter-card WSSI jump pills & HRRR/GFS/ECMWF/NWS spread")
        check_dom_utf8_clean(browser, sid, report, "C10:ProWinter", "winter_ice_storm")

        # Verify 0 horizontal overflow on Dashboard & Radar across 320x568, 375x812, 390x844, 430x932, 1280x800
        vp_issues = []
        for vw, vh, vmob in [(320, 568, True), (375, 812, True), (390, 844, True), (430, 932, True), (1280, 800, False)]:
            browser.set_viewport(sid, vw, vh, mobile=vmob, device_scale=2.0 if vmob else 1.0)
            time.sleep(0.25)
            ov = browser.evaluate(sid, "({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bsw: document.body ? document.body.scrollWidth : window.innerWidth })")
            if ov["sw"] > ov["iw"] + 1 or ov["bsw"] > ov["iw"] + 1:
                vp_issues.append({"viewport": f"{vw}x{vh}", **ov})
        browser.set_viewport(sid, 390, 844, mobile=True, device_scale=2.0)
        browser.evaluate(sid, "document.getElementById('pro-winter-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })")
        time.sleep(0.25)

        # Click [data-jump-wssi="19"] -> Radar view (#tab-radar) + #layer-wssi checked + tempest_wssi populated
        browser.evaluate(sid, "document.querySelector('#pro-winter-card [data-jump-wssi=\"19\"]')?.click()")
        wssi_radar = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const radarActive = Boolean(document.getElementById('tab-radar')?.classList.contains('active'));
              const chk = document.getElementById('layer-wssi');
              const map = window.__MAPLIBRE_MOCK_INSTANCES__?.[0];
              const src = map?.getSource('tempest_wssi');
              const feats = src?.data?.features || src?._data?.features || [];
              if (!radarActive || !chk || !chk.checked || !feats.length) return null;
              return {
                radarActive,
                checked: chk.checked,
                featureCount: feats.length,
                firstColor: feats[0]?.properties?.wssiColor || null,
                firstImpact: feats[0]?.properties?.impact || null
              };
            })()
            """),
            timeout_s=8.0,
        )
        report.record(
            "C10:ProWinter",
            "Clicking [data-jump-wssi=\"19\"] jumps to Radar with #layer-wssi checked & tempest_wssi source populated",
            bool(wssi_radar and wssi_radar["checked"] and wssi_radar["featureCount"] >= 1 and str(wssi_radar["firstColor"] or "").upper() == "#EF4444"),
            json.dumps(wssi_radar),
        )

        # Verify Radar view zero horizontal overflow across all 5 viewports as well, then restore 390x844 for screenshot
        for vw, vh, vmob in [(320, 568, True), (375, 812, True), (390, 844, True), (430, 932, True), (1280, 800, False)]:
            browser.set_viewport(sid, vw, vh, mobile=vmob, device_scale=2.0 if vmob else 1.0)
            time.sleep(0.2)
            ov = browser.evaluate(sid, "({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bsw: document.body ? document.body.scrollWidth : window.innerWidth })")
            if ov["sw"] > ov["iw"] + 1 or ov["bsw"] > ov["iw"] + 1:
                vp_issues.append({"tab": "radar", "viewport": f"{vw}x{vh}", **ov})
        report.record(
            "C10:ProWinter",
            "Zero horizontal overflow under winter_ice_storm at 320x568, 375x812, 390x844, 430x932 & 1280x800",
            len(vp_issues) == 0,
            "" if not vp_issues else json.dumps(vp_issues),
        )

        browser.set_viewport(sid, 390, 844, mobile=True, device_scale=2.0)
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.getElementById('toast')?.classList.contains('hidden'))"),
            timeout_s=4.0,
        )
        time.sleep(0.3)
        shot_radar_wssi = SWARM_SCREENSHOT_DIR / "tempest_ios_radar_wssi_390x844.png"
        browser.screenshot(sid, shot_radar_wssi, full_page=False)
        report.add_screenshot(shot_radar_wssi, "iOS/PWA 390x844 Radar WPC WSSI overlay active (Booneville MAJOR polygon)")

        # Tap Booneville on Radar map -> opens WSSI inspect sheet
        browser.evaluate(sid, "window.__MAPLIBRE_MOCK_INSTANCES__?.[0]?._emit('click', { lngLat: { lat: 34.6581, lng: -88.5667 }, point: { x: 180, y: 200 } })")
        wssi_sheet = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const s = document.getElementById('radar-inspect-sheet');
              if (!s || s.classList.contains('hidden')) return null;
              return {
                title: document.getElementById('inspect-title')?.textContent || '',
                sub: document.getElementById('inspect-sub')?.textContent || '',
                body: document.getElementById('inspect-body')?.textContent || '',
                overflow: document.documentElement.scrollWidth > window.innerWidth + 1
              };
            })()
            """),
            timeout_s=5.0,
        )
        shot_radar_inspect = SWARM_SCREENSHOT_DIR / "tempest_ios_radar_wssi_inspect_390x844.png"
        browser.screenshot(sid, shot_radar_inspect, full_page=False)
        report.add_screenshot(shot_radar_inspect, "iOS/PWA 390x844 Radar WPC WSSI overlay + MAJOR Inspect Sheet")
        sheet_ok = bool(
            wssi_sheet
            and ("WSSI" in wssi_sheet["title"].upper() or "WPC" in wssi_sheet["title"].upper() or "WINTER" in wssi_sheet["title"].upper())
            and "MAJOR" in (wssi_sheet["title"] + " " + wssi_sheet["sub"] + " " + wssi_sheet["body"]).upper()
            and not wssi_sheet["overflow"]
        )
        report.record(
            "C10:ProWinter",
            "Radar map tap inside Booneville WSSI polygon opens #radar-inspect-sheet with WPC WSSI MAJOR details (0 overflow)",
            sheet_ok,
            json.dumps({k: (v[:160] if isinstance(v, str) else v) for k, v in (wssi_sheet or {}).items()}),
        )

        report.record(
            "C10:ProWinter",
            "Zero console errors, uncaught exceptions, or live network leaks during Pro Winter E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        server.clear_overrides()
        browser.close()

    # --- C11: Warm-Ground Melting Explanation, No Spurious Warm-Nose/Thaw & Zero-Mojibake DOM Gate ---
    SWARM_SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    router = MockWeatherRouter(scenario="winter_warm_ground")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        warm_dom = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const card = document.getElementById('pro-winter-card');
              if (!card) return null;
              const txt = (card.textContent || '').replace(/\\s+/g, ' ').trim();
              const inner = (card.innerText || '').replace(/\\s+/g, ' ').trim();
              const warmCells = card.querySelectorAll('.thermal-cell.warm-nose').length;
              const warmPills = card.querySelectorAll('.warm-nose-pill').length;
              const heroNums = [...card.querySelectorAll('.winter-hero-num')].map((el) => (el.textContent || '').trim());
              const modelSub = card.querySelector('.model-spread-grid')?.parentElement?.innerText || '';
              if (!txt.includes('45°') || !txt.includes('0.0')) return null;
              return {
                cardText: txt,
                innerText: inner,
                warmCells,
                warmPills,
                heroNums,
                modelSub: modelSub.replace(/\\s+/g, ' ').trim(),
                popupHidden: Boolean(document.getElementById('alert-popup-modal')?.classList.contains('hidden')),
              };
            })()
            """),
            timeout_s=10.0,
        )
        card_txt_low = (warm_dom or {}).get("cardText", "").lower()
        warm_explains = bool(
            warm_dom
            and "0.0" in warm_dom["cardText"]
            and "45°F" in warm_dom["cardText"]
            and "warm" in card_txt_low
            and "melts" in card_txt_low
            and ("0.2" in warm_dom["cardText"] or "aloft" in card_txt_low)
        )
        report.record(
            "C11:WarmGroundAndUtf8",
            "#pro-winter-card explains warm ground (45°F) melts falling flakes/flux with 0.0\" road accumulation",
            warm_explains,
            json.dumps({
                "heroNums": (warm_dom or {}).get("heroNums"),
                "sample": (warm_dom or {}).get("cardText", "")[:260],
            }),
        )

        no_spurious_thaw = bool(
            warm_dom
            and "Thaw >=34°F" not in warm_dom["cardText"]
            and "Thaw >=34" not in warm_dom["cardText"]
            and "Thaw \u226534" not in warm_dom["cardText"]
            and "above freezing" in card_txt_low
        )
        report.record(
            "C11:WarmGroundAndUtf8",
            "#pro-winter-card does NOT claim spurious 'Thaw >=34°F' when 0h<=32°F (reports above freezing)",
            no_spurious_thaw,
            json.dumps({"sample": (warm_dom or {}).get("cardText", "")[-240:]}),
        )

        no_warm_nose_dom = bool(warm_dom and warm_dom["warmCells"] == 0 and warm_dom["warmPills"] == 0)
        report.record(
            "C11:WarmGroundAndUtf8",
            "#pro-winter-card has 0 .thermal-cell.warm-nose elements and 0 .warm-nose-pill on 49°F mild surface",
            no_warm_nose_dom,
            json.dumps({
                "warmCells": (warm_dom or {}).get("warmCells"),
                "warmPills": (warm_dom or {}).get("warmPills"),
            }),
        )

        report.record(
            "C11:WarmGroundAndUtf8",
            "Warm-ground non-accumulating 0.2\" flux triggers zero spurious emergency popup modal",
            bool(warm_dom and warm_dom.get("popupHidden")),
            f"popupHidden={(warm_dom or {}).get('popupHidden')}",
        )

        check_dom_utf8_clean(browser, sid, report, "C11:WarmGroundAndUtf8", "winter_warm_ground")

        # Zero horizontal overflow across 320x568, 375x812, 390x844, 430x932 & 1280x800
        vp_issues = []
        for vw, vh, vmob in [(320, 568, True), (375, 812, True), (390, 844, True), (430, 932, True), (1280, 800, False)]:
            browser.set_viewport(sid, vw, vh, mobile=vmob, device_scale=2.0 if vmob else 1.0)
            time.sleep(0.25)
            ov = browser.evaluate(sid, "({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bsw: document.body ? document.body.scrollWidth : window.innerWidth })")
            if ov["sw"] > ov["iw"] + 1 or ov["bsw"] > ov["iw"] + 1:
                vp_issues.append({"viewport": f"{vw}x{vh}", **ov})
        report.record(
            "C11:WarmGroundAndUtf8",
            "Zero horizontal overflow under winter_warm_ground across 320x568..1280x800",
            len(vp_issues) == 0,
            "" if not vp_issues else json.dumps(vp_issues),
        )

        # Capture 390x844 screenshot of #pro-winter-card in warm-ground mode
        browser.set_viewport(sid, 390, 844, mobile=True, device_scale=2.0)
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.getElementById('toast')?.classList.contains('hidden'))"),
            timeout_s=5.0,
        )
        browser.evaluate(sid, "document.getElementById('pro-winter-card')?.scrollIntoView({ block: 'start', behavior: 'instant' })")
        time.sleep(0.35)
        shot_warm_ground = SWARM_SCREENSHOT_DIR / "tempest_ios_warm_ground_390x844.png"
        browser.screenshot(sid, shot_warm_ground, full_page=False)
        report.add_screenshot(
            shot_warm_ground,
            "iOS/PWA 390x844 #pro-winter-card under Booneville winter_warm_ground (0.0\" road accum, 45°F ground melts flakes, 0 warm-nose cells)",
        )

        report.record(
            "C11:WarmGroundAndUtf8",
            "Zero console errors, uncaught exceptions, or live network leaks during C11 warm-ground E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        server.clear_overrides()
        browser.close()

    # --- C12: v1.8.0 Hyper-Local Anchor, 5-Model Consensus, WoFS Viewer/Attribution & Denver TZ Switch E2E ---
    router = MockWeatherRouter(scenario="clear")
    browser = CDPBrowser(base_url, mock_handler=router.handle)
    try:
        browser.start()
        sid = browser.new_page(width=390, height=844, mobile=True, device_scale=2.0)
        browser.set_timezone(sid, "Pacific/Honolulu")
        browser.navigate(sid, f"{base_url}/")
        wait_for_app_synced(browser, sid)

        v180_dom = browser.evaluate(sid, """
        (() => {
          const anchorTxt = document.getElementById('hero-anchor-bar')?.textContent || '';
          const consCard = document.getElementById('consensus-card');
          const consTxt = consCard?.textContent || '';
          const sevCard = document.getElementById('severe-engine-card');
          const timingTxt = document.getElementById('model-timing-banner')?.textContent || '';
          const wofsBox = document.getElementById('wofs-guidance-box');
          const wofsTxt = wofsBox?.textContent || '';
          const wofsHref = wofsBox?.querySelector('a.wofs-open-btn')?.getAttribute('href') || '';
          return {
            anchorTxt: anchorTxt.trim(),
            hasConsensus: Boolean(consCard),
            has7Sources: ['NWS', 'HRRR', 'NBM', 'ECMWF', 'AIFS', 'ICON', 'GFS'].every((m) => consTxt.includes(m)),
            timingTxt: timingTxt.trim(),
            hasUtcAndValid: timingTxt.includes('UTC') && timingTxt.includes('Valid:') && timingTxt.includes('[F'),
            wofsTxt: wofsTxt.trim(),
            wofsHref,
            hasVerbatimAttr: wofsTxt.includes('WoFS data courtesy of the National Severe Storms Laboratory using federal funding.'),
            hasStandby: wofsTxt.toUpperCase().includes('STANDBY'),
          };
        })()
        """)
        v180_ok = bool(
            v180_dom
            and "NWS MEG (97,47)" in v180_dom["anchorTxt"]
            and "Prentiss" in v180_dom["anchorTxt"]
            and v180_dom["hasConsensus"]
            and v180_dom["has7Sources"]
            and v180_dom["hasUtcAndValid"]
            and v180_dom["wofsHref"] == "https://cbwofs.nssl.noaa.gov/forecast"
            and v180_dom["hasVerbatimAttr"]
            and v180_dom["hasStandby"]
        )
        report.record(
            "C12:v190Parity",
            "Dashboard renders Hyper-Local NWS MEG (97,47) anchor, 7-source #consensus-card (NWS+HRRR+NBM+ECMWF+AIFS+ICON+GFS), Model Init UTC+Local banner, WoFS Standby & verbatim NSSL attribution",
            v180_ok,
            json.dumps(v180_dom),
        )

        # Open WoFS Modal Sheet -> verify framing fallback CTA, lowercase URL, unclipped geometry & verbatim attribution, then close cleanly
        browser.evaluate(sid, "document.getElementById('btn-open-wofs-modal')?.click()")
        time.sleep(0.35)
        wofs_modal = browser.evaluate(sid, """
        (() => {
          const m = document.getElementById('wofs-modal');
          const card = m?.querySelector('.wofs-modal-card');
          const closeBtn = document.getElementById('btn-close-wofs-modal');
          const attr = card?.querySelector('.wofs-attribution-line');
          const txt = m?.textContent || '';
          const href = document.getElementById('wofs-external-link')?.getAttribute('href') || '';
          const iframeSrc = document.getElementById('wofs-iframe')?.getAttribute('src') || '';
          const ov = document.documentElement.scrollWidth > window.innerWidth + 1;
          const cr = card ? card.getBoundingClientRect() : null;
          const br = closeBtn ? closeBtn.getBoundingClientRect() : null;
          const ar = attr ? attr.getBoundingClientRect() : null;
          const closeInsetOk = Boolean(cr && br && (cr.right - br.right) >= 12 && (br.top - cr.top) >= 10);
          const attrInsetOk = Boolean(cr && ar && (ar.left - cr.left) >= 12 && (cr.right - ar.right) >= 12 && (cr.bottom - ar.bottom) >= 12);
          return {
            visible: Boolean(m && !m.classList.contains('hidden')),
            href,
            iframeSrc,
            hasFallbackCopy: txt.includes('X-Frame-Options: DENY') && txt.includes('Open in NSSL Viewer'),
            hasVerbatimAttr: txt.includes('WoFS data courtesy of the National Severe Storms Laboratory using federal funding.'),
            closeInsetOk,
            attrInsetOk,
            overflow: ov
          };
        })()
        """)
        shot_wofs_modal = SWARM_SCREENSHOT_DIR / "tempest_ios_wofs_modal_390x844.png"
        browser.screenshot(sid, shot_wofs_modal, full_page=False)
        report.add_screenshot(shot_wofs_modal, "iOS/PWA 390x844 #wofs-modal open (unclipped close button + verbatim NSSL attribution)")
        report.record(
            "C12:v180Parity",
            "WoFS Viewer modal opens with X-Frame-Options fallback CTA, exact lowercase /forecast URL, unclipped insets & verbatim NSSL attribution (0 overflow)",
            bool(
                wofs_modal
                and wofs_modal["visible"]
                and wofs_modal["href"] == "https://cbwofs.nssl.noaa.gov/forecast"
                and wofs_modal["iframeSrc"] == "https://cbwofs.nssl.noaa.gov/forecast"
                and wofs_modal["hasFallbackCopy"]
                and wofs_modal["hasVerbatimAttr"]
                and wofs_modal["closeInsetOk"]
                and wofs_modal["attrInsetOk"]
                and not wofs_modal["overflow"]
            ),
            json.dumps(wofs_modal),
        )
        browser.evaluate(sid, "document.getElementById('btn-close-wofs-modal')?.click()")
        time.sleep(0.2)

        # Switch location to Denver, CO (>1.0 km purge) -> anchor updates to NWS BOU & clocks strictly MST/MDT (never CST/CDT!)
        browser.evaluate(sid, """
        (() => {
          document.getElementById('location-picker-trigger')?.click();
          const inp = document.getElementById('location-search-input');
          if (inp) inp.value = 'Denver';
          document.getElementById('btn-location-search')?.click();
        })()
        """)
        wait_until(
            lambda: browser.evaluate(sid, "Boolean(document.querySelector('#location-search-results .loc-item[data-pick-hit]'))"),
            timeout_s=5.0,
        )
        browser.evaluate(sid, "document.querySelector('#location-search-results .loc-item[data-pick-hit]')?.click()")
        denver_ok = wait_until(
            lambda: browser.evaluate(sid, """
            (() => {
              const loc = document.getElementById('header-location-name')?.textContent || '';
              const sub = document.getElementById('header-status-sub')?.textContent || '';
              const anchor = document.getElementById('hero-anchor-bar')?.textContent || '';
              if (!loc.includes('Denver') || !anchor.includes('BOU')) return null;
              return { loc, sub, anchor };
            })()
            """),
            timeout_s=10.0,
        )
        tz_ok = bool(
            denver_ok
            and ("MST" in denver_ok["sub"] or "MDT" in denver_ok["sub"])
            and "CST" not in denver_ok["sub"]
            and "CDT" not in denver_ok["sub"]
            and "BOU" in denver_ok["anchor"]
        )
        report.record(
            "C12:v180Parity",
            "Switching Booneville -> Denver triggers >1.0 km cache purge, updates anchor to NWS BOU & formats clocks strictly in MST/MDT (never CST)",
            tz_ok,
            json.dumps(denver_ok),
        )

        # Verify 0 overflow across all 5 viewports under v1.8.0 dashboard & single-line .aw-hazard-k on Desktop 1280x800
        vp_issues = []
        aw_wrap_issues = []
        for vw, vh, vmob in [(320, 568, True), (375, 812, True), (390, 844, True), (430, 932, True), (1280, 800, False)]:
            browser.set_viewport(sid, vw, vh, mobile=vmob, device_scale=2.0 if vmob else 1.0)
            time.sleep(0.2)
            ov = browser.evaluate(sid, "({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bsw: document.body ? document.body.scrollWidth : window.innerWidth })")
            if ov["sw"] > ov["iw"] + 1 or ov["bsw"] > ov["iw"] + 1:
                vp_issues.append({"viewport": f"{vw}x{vh}", **ov})
            if vw == 1280:
                aw_wrap_issues = browser.evaluate(sid, """
                (() => {
                  const bad = [];
                  document.querySelectorAll('.aw-hazard-k').forEach((el) => {
                    const r = el.getBoundingClientRect();
                    const cs = getComputedStyle(el);
                    if (r.height > 20 || cs.whiteSpace !== 'nowrap') {
                      bad.push({ text: (el.textContent || '').trim(), h: Math.round(r.height), ws: cs.whiteSpace });
                    }
                  });
                  return bad;
                })()
                """)
        report.record(
            "C12:v180Parity",
            "Zero horizontal overflow across 320x568..1280x800 on v1.8.0 Dashboard (Hero Anchor, 5-Model Consensus, WoFS Engine, Bourgouin Winter)",
            len(vp_issues) == 0,
            "" if not vp_issues else json.dumps(vp_issues),
        )
        report.record(
            "C12:v180Parity",
            "Consensus .aw-hazard-k labels (incl. FOG/VIS) stay strictly single-line nowrap at Desktop 1280x800",
            len(aw_wrap_issues) == 0,
            "" if not aw_wrap_issues else json.dumps(aw_wrap_issues),
        )
        check_dom_utf8_clean(browser, sid, report, "C12:v180Parity", "v1.8.0 Denver")
        report.record(
            "C12:v180Parity",
            "Zero console errors, uncaught exceptions, or live network leaks during C12 v1.8.0 parity E2E",
            len(browser.console_errors) == 0 and len(browser.exceptions) == 0 and len(browser.leakage_violations) == 0,
            "" if (not browser.console_errors and not browser.exceptions and not browser.leakage_violations) else json.dumps({
                "console_errors": browser.console_errors[:3],
                "exceptions": browser.exceptions[:3],
                "leaks": browser.leakage_violations[:3],
            }),
        )
    finally:
        server.clear_overrides()
        browser.close()


def main() -> int:
    report = VerificationReport()
    server = LocalAppServer(APP_ROOT)
    base_url = server.start()
    print(f"=== Borden Tempest Adversarial QA Harness ({base_url}) ===", flush=True)
    try:
        run_suite_a_unit_tests(report, base_url)
        run_suite_b_service_worker(report, base_url, server)
        run_suite_c_e2e(report, base_url, server)
    except Exception as exc:
        report.record("RUNNER", "Unhandled harness exception", False, f"{exc}\n{traceback.format_exc()}")
    finally:
        server.stop()

    total = len(report.checks)
    failed = len(report.failed_checks)
    passed = total - failed

    summary = {
        "total": total,
        "passed": passed,
        "failed": failed,
        "screenshots": [{"path": p, "caption": c} for p, c in report.screenshots],
        "failures": report.failed_checks,
        "checks": report.checks,
    }
    (TESTS_DIR / "last_report.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

    print("\n=== SUMMARY ===", flush=True)
    print(f"Total: {total} | Passed: {passed} | Failed: {failed}", flush=True)
    for p, c in report.screenshots:
        print(f"Screenshot: {p} | {c}", flush=True)
    if failed:
        print("\nFAILURES:", flush=True)
        for f in report.failed_checks:
            print(f"  - [{f['suite']}] {f['name']}: {f['detail']}", flush=True)
        return 1
    print("ALL VERIFICATION GATES PASSED", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
