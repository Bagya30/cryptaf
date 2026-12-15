#!/usr/bin/env python3
"""Vulnerability checks: npm audit --omit=dev (root & functions), flutter pub outdated, legacy-key scan."""

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

SHA = os.environ.get("GITHUB_SHA", "local")
ENV = "GitHub Actions (ubuntu-latest)"
ARTIFACT = "vulnerability-test-report"


def make_row(tid, scenario, inp, expected, actual, status, elapsed_ms, defect=""):
    return {
        "Test ID": tid,
        "Module": "Vulnerability",
        "Scenario": scenario,
        "Preconditions": "Repository checked out at target commit",
        "Test input": inp,
        "Expected result": expected,
        "Actual result": actual,
        "Status": status,
        "Source commit": SHA,
        "Environment": ENV,
        "Execution time": f"{elapsed_ms:.1f} ms",
        "Evidence": ARTIFACT,
        "Defect ID": defect,
    }


def run_npm_audit(cwd: Path, tid: str, label: str, out_file: Path) -> dict:
    t0 = time.perf_counter()
    proc = subprocess.run(
        ["npm", "audit", "--omit=dev", "--json"],
        cwd=str(cwd),
        capture_output=True,
        text=True,
    )
    elapsed = (time.perf_counter() - t0) * 1000
    out_file.write_text(proc.stdout or proc.stderr, encoding="utf-8")
    try:
        data = json.loads(proc.stdout)
        v = data.get("metadata", {}).get("vulnerabilities", {})
        crit = v.get("critical", 0)
        high = v.get("high", 0)
        mod = v.get("moderate", 0)
        total = v.get("total", 0)
        status = "PASS" if (crit == 0 and high == 0 and mod == 0) else "FAIL"
        actual = f"critical={crit}, high={high}, moderate={mod}, total={total}"
        defect = f"DEF-{tid}" if status == "FAIL" else ""
    except Exception as exc:
        status = "FAIL"
        actual = f"Failed to parse npm audit JSON: {exc}"
        defect = f"DEF-{tid}"
    return make_row(
        tid,
        f"{label} npm audit (--omit=dev)",
        f"npm audit --omit=dev --json in {label}",
        "0 critical, 0 high, 0 moderate vulnerabilities",
        actual,
        status,
        elapsed,
        defect,
    )


def main() -> int:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "results/vulnerability")
    out_dir.mkdir(parents=True, exist_ok=True)
    repo = Path(".").resolve()
    rows = []

    rows.append(run_npm_audit(repo, "VULN-001", "root", out_dir / "npm-root-audit-prod.json"))
    rows.append(run_npm_audit(repo / "functions", "VULN-002", "functions", out_dir / "npm-functions-audit-prod.json"))

    # flutter pub outdated
    t0 = time.perf_counter()
    proc = subprocess.run(["flutter", "pub", "outdated", "--json"], capture_output=True, text=True)
    elapsed = (time.perf_counter() - t0) * 1000
    (out_dir / "flutter-pub-outdated.json").write_text(proc.stdout or proc.stderr, encoding="utf-8")
    try:
        raw = proc.stdout or ""
        idx = raw.find("{")
        if idx == -1:
            raise ValueError("No JSON object found in flutter pub outdated output")
        data = json.loads(raw[idx:])
        pkgs = data.get("packages", [])
        outdated = [p["package"] for p in pkgs if p.get("resolvable") != p.get("current")]
        rows.append(make_row(
            "VULN-003",
            "flutter pub outdated check",
            "flutter pub outdated --json",
            "Report outdated packages",
            f"packages={len(pkgs)}, outdated_count={len(outdated)}",
            "PASS" if proc.returncode == 0 else "NOT RUN",
            elapsed,
        ))
    except Exception as exc:
        rows.append(make_row("VULN-003", "flutter pub outdated check", "flutter pub outdated --json", "Valid JSON", f"Tool/parse error: {exc}", "NOT RUN", elapsed, ""))

    # Legacy shared key & secret scan
    t0 = time.perf_counter()
    crypto_file = repo / "lib" / "services" / "crypto_service.dart"
    pubspec_file = repo / "pubspec.yaml"
    hits = []
    if crypto_file.is_file() and re.search(r"legacy|sharedKey|CRYPTAF", crypto_file.read_text(encoding="utf-8", errors="ignore"), re.I):
        hits.append("lib/services/crypto_service.dart")
    if pubspec_file.is_file() and re.search(r"\.env|shared", pubspec_file.read_text(encoding="utf-8", errors="ignore"), re.I):
        hits.append("pubspec.yaml")
    elapsed = (time.perf_counter() - t0) * 1000
    status = "FAIL" if hits else "PASS"
    rows.append(make_row(
        "VULN-004",
        "Legacy shared key absent from client bundle",
        "Static scan of lib/services/crypto_service.dart and pubspec.yaml",
        "No bundled legacy shared key in client source",
        f"Legacy key pattern found in: {', '.join(hits)}" if hits else "No hits",
        status,
        elapsed,
        "DEF-VULN-004" if status == "FAIL" else "",
    ))

    with (out_dir / "vulnerability_results.json").open("w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
