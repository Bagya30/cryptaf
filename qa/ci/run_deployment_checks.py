#!/usr/bin/env python3
"""Read-only HTTP checks of https://cryptaf-36296.web.app/."""

import hashlib
import json
import os
import sys
import time
import urllib.request
from pathlib import Path

BASE_URL = "https://cryptaf-36296.web.app/"
SHA = os.environ.get("GITHUB_SHA", "local")
ENV = "GitHub Actions (ubuntu-latest)"
ARTIFACT = "deployment-test-report"


def make_row(tid, scenario, expected, actual, status, elapsed_ms, defect=""):
    return {
        "Test ID": tid,
        "Module": "Deployment Status",
        "Scenario": scenario,
        "Preconditions": "Publicly hosted Firebase Hosting site",
        "Test input": BASE_URL,
        "Expected result": expected,
        "Actual result": actual,
        "Status": status,
        "Source commit": SHA,
        "Environment": ENV,
        "Execution time": f"{elapsed_ms:.1f} ms",
        "Evidence": ARTIFACT,
        "Defect ID": defect,
    }


def main() -> int:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "results/deployment")
    out_dir.mkdir(parents=True, exist_ok=True)
    rows = []

    # 1. Root URL HTTP 200 & headers
    t0 = time.perf_counter()
    try:
        req = urllib.request.Request(BASE_URL, method="GET")
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read()
            headers = dict(resp.headers.items())
            code = resp.status
            sha256 = hashlib.sha256(body).hexdigest()
        elapsed = (time.perf_counter() - t0) * 1000
        status = "PASS" if code == 200 else "FAIL"
        actual = f"HTTP {code}; SHA-256={sha256}; Content-Type={headers.get('Content-Type', 'unknown')}"
        rows.append(make_row("DEP-001", "Root page returns HTTP 200", "HTTP 200", actual, status, elapsed))

        # 2. Security headers observation
        sec_headers = {k: headers[k] for k in headers if k.lower() in {
            "strict-transport-security", "x-content-type-options", "x-frame-options", "content-security-policy"
        }}
        rows.append(make_row(
            "DEP-002",
            "Observe HTTP security headers on root response",
            "Headers recorded as observed",
            f"Observed security headers: {json.dumps(sec_headers) if sec_headers else 'none present'}",
            "PASS",
            0.0,
        ))
    except Exception as exc:
        elapsed = (time.perf_counter() - t0) * 1000
        rows.append(make_row("DEP-001", "Root page returns HTTP 200", "HTTP 200", f"Error: {exc}", "FAIL", elapsed, "DEF-DEP-001"))

    # 3. main.dart.js served
    t0 = time.perf_counter()
    js_url = BASE_URL + "main.dart.js"
    try:
        with urllib.request.urlopen(js_url, timeout=30) as resp:
            js_body = resp.read()
            code = resp.status
            js_sha = hashlib.sha256(js_body).hexdigest()
        elapsed = (time.perf_counter() - t0) * 1000
        status = "PASS" if code == 200 and len(js_body) > 0 else "FAIL"
        rows.append(make_row(
            "DEP-003",
            "main.dart.js bundle is served",
            "HTTP 200 with non-empty JS bundle",
            f"HTTP {code}; bytes={len(js_body)}; SHA-256={js_sha}",
            status,
            elapsed,
        ))
    except Exception as exc:
        elapsed = (time.perf_counter() - t0) * 1000
        rows.append(make_row("DEP-003", "main.dart.js bundle is served", "HTTP 200", f"Error: {exc}", "FAIL", elapsed, "DEF-DEP-003"))

    with (out_dir / "deployment_results.json").open("w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
