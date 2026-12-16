#!/usr/bin/env python3
"""Generate qa_artifacts/Cryptaf_QA_Test_Report.xlsx from real CI JSON outputs."""

import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
import openpyxl
from openpyxl.styles import Font, PatternFill

QA_DIR = Path("qa_artifacts")
OUT_XLSX = QA_DIR / "Cryptaf_QA_Test_Report.xlsx"


def parse_flutter_ndjson(path: Path) -> list[dict]:
    if not path.is_file():
        raise FileNotFoundError(f"Missing Flutter test output: {path}")
    tests = {}
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            if ev.get("type") == "testStart":
                t = ev.get("test", {})
                name = t.get("name", "")
                if not name.startswith("loading "):
                    tests[t["id"]] = (name, t.get("url", ""))
            elif ev.get("type") == "testDone" and ev.get("testID") in tests and (
                not ev.get("hidden") or ev.get("result") in ("failure", "error")
            ):
                tid = ev["testID"]
                name, url = tests[tid]
                res = ev.get("result", "error")
                status = "PASS" if res == "success" else ("SKIPPED" if ev.get("skipped") else "FAIL")
                rows.append({
                    "id": f"FLT-{len(rows)+1:03d}",
                    "suite": Path(url).name if url else "flutter_test",
                    "name": name,
                    "category": "Unit/Widget",
                    "status": status,
                    "duration": ev.get("time", 0),
                })
    return rows


def parse_jest_json(path: Path, prefix: str) -> list[dict]:
    if not path.is_file():
        raise FileNotFoundError(f"Missing Jest output: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = []
    for sr in data.get("testResults", []):
        suite_name = Path(sr.get("name", "")).name
        for a in sr.get("assertionResults", []):
            st_raw = a.get("status", "failed")
            status = "PASS" if st_raw == "passed" else ("SKIPPED" if st_raw == "pending" else "FAIL")
            rows.append({
                "id": f"{prefix}-{len(rows)+1:03d}",
                "suite": suite_name,
                "name": a.get("fullName", a.get("title", "")),
                "status": status,
                "duration": a.get("duration") or 0,
            })
    return rows


def parse_lcov_pct(path: Path) -> str:
    if not path.is_file():
        return "N/A"
    lf = lh = 0
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if line.startswith("LF:"):
            lf += int(line[3:])
        elif line.startswith("LH:"):
            lh += int(line[3:])
    return f"{(lh / lf * 100):.1f}% ({lh}/{lf})" if lf else "N/A"


def parse_security_findings(path: Path) -> list[list[str]]:
    if not path.is_file():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("| SEC-"):
            parts = [p.strip() for p in line.strip("|").split("|")]
            if len(parts) >= 6:
                rows.append(parts[:6])
    return rows


def style_header(ws, ncols: int):
    font = Font(bold=True, color="FFFFFF")
    fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    for c in range(1, ncols + 1):
        cell = ws.cell(1, c)
        cell.font = font
        cell.fill = fill
    ws.freeze_panes = "A2"


def main() -> int:
    flt_rows = parse_flutter_ndjson(QA_DIR / "flutter_test_results.json")
    fs_rows = parse_jest_json(QA_DIR / "firestore_rules_results.json", "FSR")
    em_rows = parse_jest_json(QA_DIR / "emergency_script_results.json", "EMS")
    sec_rows = parse_security_findings(Path("docs/CRYPTAF_SECURITY_FINDINGS_REPORT.md"))
    cov_pct = parse_lcov_pct(Path("coverage/lcov.info"))

    wb = openpyxl.Workbook()
    ws_sum = wb.active
    ws_sum.title = "Executive Summary"

    sha = os.environ.get("GITHUB_SHA", "local")
    branch = os.environ.get("GITHUB_REF_NAME", "qa/ci-evidence")
    run_id = os.environ.get("GITHUB_RUN_ID", "local")
    repo = os.environ.get("GITHUB_REPOSITORY", "Bagya30/cryptaf")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id != "local" else "local"

    ws_sum.append(["Cryptaf QA Test Report", ""])
    ws_sum.append(["Commit SHA", sha])
    ws_sum.append(["Branch", branch])
    ws_sum.append(["CI Run URL", run_url])
    ws_sum.append(["Timestamp (UTC)", datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")])
    ws_sum.append(["Flutter Version", "3.22.1"])
    ws_sum.append(["Line Coverage", cov_pct])
    ws_sum.append([])
    ws_sum.append(["Suite", "Total", "Passed", "Failed", "Skipped", "Pass %"])

    def add_suite_sheet(title: str, headers: list[str], data_rows: list[list]):
        ws = wb.create_sheet(title=title)
        ws.append(headers)
        style_header(ws, len(headers))
        for r in data_rows:
            ws.append(r)
        ws.auto_filter.ref = f"A1:{openpyxl.utils.get_column_letter(len(headers))}{len(data_rows)+1}"

    add_suite_sheet(
        "Flutter Tests",
        ["Test ID", "File/Suite", "Test Case Name", "Category", "Status", "Duration (ms)"],
        [[r["id"], r["suite"], r["name"], r["category"], r["status"], r["duration"]] for r in flt_rows],
    )
    add_suite_sheet(
        "Firestore Rules Tests",
        ["Test ID", "Suite", "Test Case Name", "Status", "Duration (ms)"],
        [[r["id"], r["suite"], r["name"], r["status"], r["duration"]] for r in fs_rows],
    )
    add_suite_sheet(
        "Emergency Script Tests",
        ["Test ID", "Suite", "Test Case Name", "Status", "Duration (ms)"],
        [[r["id"], r["suite"], r["name"], r["status"], r["duration"]] for r in em_rows],
    )
    add_suite_sheet(
        "Security Findings",
        ["ID", "Severity", "Component", "Evidence", "Status", "Recommendation"],
        sec_rows,
    )

    suites_meta = [
        ("Flutter Tests", len(flt_rows), sum(1 for r in flt_rows if r["status"] == "PASS"), sum(1 for r in flt_rows if r["status"] == "FAIL"), sum(1 for r in flt_rows if r["status"] == "SKIPPED")),
        ("Firestore Rules Tests", len(fs_rows), sum(1 for r in fs_rows if r["status"] == "PASS"), sum(1 for r in fs_rows if r["status"] == "FAIL"), sum(1 for r in fs_rows if r["status"] == "SKIPPED")),
        ("Emergency Script Tests", len(em_rows), sum(1 for r in em_rows if r["status"] == "PASS"), sum(1 for r in em_rows if r["status"] == "FAIL"), sum(1 for r in em_rows if r["status"] == "SKIPPED")),
    ]
    for name, tot, p, f, s in suites_meta:
        pct = f"{(p / tot * 100):.1f}%" if tot else "0.0%"
        ws_sum.append([name, tot, p, f, s, pct])

    g_tot = sum(x[1] for x in suites_meta)
    g_p = sum(x[2] for x in suites_meta)
    g_f = sum(x[3] for x in suites_meta)
    g_s = sum(x[4] for x in suites_meta)
    g_pct = f"{(g_p / g_tot * 100):.1f}%" if g_tot else "0.0%"
    ws_sum.append(["GRAND TOTAL", g_tot, g_p, g_f, g_s, g_pct])

    wb.save(OUT_XLSX)
    print(f"Generated {OUT_XLSX}: Grand Total {g_p}/{g_tot} passed ({g_pct})")

    sev_counts = {}
    for sr in sec_rows:
        sev = sr[1]
        sev_counts[sev] = sev_counts.get(sev, 0) + 1
    sev_str = ", ".join(f"{k}: {v}" for k, v in sev_counts.items()) if sev_counts else "None"

    md_lines = [
        "## 📊 Cryptaf QA Suite Summary",
        "",
        "| Suite Name | Total | Passed | Failed | Skipped | Pass % |",
        "| :--- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for name, tot, p, f, s in suites_meta:
        pct = f"{(p / tot * 100):.1f}%" if tot else "0.0%"
        md_lines.append(f"| {name} | {tot} | {p} | {f} | {s} | {pct} |")
    md_lines.append(f"| **Grand Total** | **{g_tot}** | **{g_p}** | **{g_f}** | **{g_s}** | **{g_pct}** |")
    md_lines.append("")
    md_lines.append(f"- **Line Coverage:** {cov_pct}")
    md_lines.append(f"- **Security Findings:** {sev_str}")
    summary_md = "\n".join(md_lines) + "\n"

    gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh_summary:
        with open(gh_summary, "a", encoding="utf-8") as f:
            f.write(summary_md)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
