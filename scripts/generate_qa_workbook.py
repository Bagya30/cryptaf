#!/usr/bin/env python3
"""Generate Cryptaf_QA_Test_Report.xlsx from CI JSON outputs and enforce QA gate."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
import openpyxl
from openpyxl.styles import Font, PatternFill

VALID_STATUSES = ("PASS", "FAIL", "ERROR", "BLOCKED", "SKIPPED", "NOT RUN")


def _make_row(
    row_id: str,
    suite: str,
    name: str,
    status: str,
    duration: int | float = 0,
    category: str = "Unit/Widget",
    details: str = "",
) -> dict:
    return {
        "id": row_id,
        "suite": suite,
        "name": name,
        "category": category,
        "status": status,
        "duration": duration,
        "details": details,
    }


def parse_flutter_ndjson(
    path: Path,
    exit_code: int | None = None,
    expected_suites: list[str] | None = None,
    allow_skipped: bool = False,
) -> tuple[list[dict], list[str]]:
    """Parse Flutter machine/file-reporter NDJSON without dropping failures."""
    diagnostics: list[str] = []
    rows: list[dict] = []

    def next_id() -> str:
        return f"FLT-{len(rows) + 1:03d}"

    if not path.is_file():
        status = "ERROR" if (exit_code is not None and exit_code != 0) else "NOT RUN"
        msg = f"Missing Flutter test output: {path}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Flutter test suite output", status, details=msg))
        return rows, diagnostics

    raw_text = path.read_text(encoding="utf-8", errors="replace")
    if not raw_text.strip():
        msg = f"Empty Flutter test output: {path}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Flutter test suite output", "ERROR", details=msg))
        return rows, diagnostics

    suites: dict[int, str] = {}
    tests: dict[int, tuple[str, str, str, int | None, bool]] = {}
    counted_ids: set[int] = set()
    saw_done = False
    done_success: bool | None = None
    malformed_lines = 0
    error_events: list[str] = []

    def resolve_suite(suite_id: int | None, root_url: str, url: str) -> str:
        if suite_id is not None and suite_id in suites:
            return suites[suite_id]
        if root_url:
            return Path(root_url).name
        if url and not url.startswith("package:flutter_test/"):
            return Path(url).name
        return "flutter_test"

    for line_no, raw_line in enumerate(raw_text.splitlines(), start=1):
        line = raw_line.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError as exc:
            malformed_lines += 1
            diagnostics.append(f"Malformed NDJSON line {line_no}: {exc}")
            continue

        if not isinstance(ev, dict):
            malformed_lines += 1
            diagnostics.append(f"Non-object NDJSON event at line {line_no}")
            continue

        ev_type = ev.get("type")
        if ev_type == "suite":
            s = ev.get("suite", {})
            sid = s.get("id")
            spath = str(s.get("path", "")).strip()
            if sid is not None and spath:
                suites[sid] = Path(spath).name
        elif ev_type == "testStart":
            t = ev.get("test", {})
            tid = t.get("id")
            name = str(t.get("name", ""))
            url = str(t.get("url", ""))
            root_url = str(t.get("root_url", ""))
            suite_id = t.get("suiteID")
            is_loading = name.startswith("loading ")
            if tid is not None:
                tests[tid] = (name, url, root_url, suite_id, is_loading)
        elif ev_type == "error":
            err_msg = str(ev.get("error", "Unknown test runner error")).strip()
            tid = ev.get("testID")
            suite_name = "flutter_test"
            if tid in tests:
                t_name, t_url, t_root_url, t_suite_id, _ = tests[tid]
                if t_name.startswith("loading "):
                    suite_name = Path(t_name.removeprefix("loading ").strip()).name or "flutter_test"
                else:
                    suite_name = resolve_suite(t_suite_id, t_root_url, t_url)
            error_events.append(f"[{suite_name}] {err_msg}")
        elif ev_type == "testDone":
            tid = ev.get("testID")
            if tid is None or tid in counted_ids:
                continue
            name, url, root_url, suite_id, is_loading = tests.get(
                tid, (f"testID:{tid}", "", "", None, False)
            )
            res = str(ev.get("result", "error")).lower()
            hidden = bool(ev.get("hidden", False))
            skipped = bool(ev.get("skipped", False))

            if is_loading:
                suite_name = Path(name.removeprefix("loading ").strip()).name or "flutter_test"
                if hidden and res == "success" and not skipped:
                    continue
                counted_ids.add(tid)
                status = "SKIPPED" if skipped else "ERROR"
                rows.append(
                    _make_row(
                        next_id(),
                        suite_name,
                        name,
                        status,
                        duration=ev.get("time", 0) or 0,
                        category="Compile/Load",
                        details=f"Loading/compilation event result={res}",
                    )
                )
                continue

            if hidden and res == "success" and not skipped:
                continue

            counted_ids.add(tid)
            if skipped:
                status = "SKIPPED"
            elif res == "success":
                status = "PASS"
            elif res == "failure":
                status = "FAIL"
            else:
                status = "ERROR"

            suite_name = resolve_suite(suite_id, root_url, url)
            rows.append(
                _make_row(
                    next_id(),
                    suite_name,
                    name,
                    status,
                    duration=ev.get("time", 0) or 0,
                    category="Unit/Widget",
                )
            )
        elif ev_type == "done":
            saw_done = True
            done_success = ev.get("success")

    if malformed_lines > 0:
        msg = f"Malformed NDJSON: {malformed_lines} invalid line(s) in {path.name}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "NDJSON stream integrity", "ERROR", category="Runner", details=msg))

    if error_events and not any(r["status"] in ("FAIL", "ERROR") for r in rows):
        for err in error_events:
            diagnostics.append(err)
            rows.append(_make_row(next_id(), "flutter_test", "Flutter runner error", "ERROR", category="Compile/Load", details=err[:300]))

    if not saw_done:
        msg = "Missing completion ('done') event — interrupted or crashed run"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Runner completion check", "ERROR", category="Runner", details=msg))
    elif done_success is False and not any(r["status"] in ("FAIL", "ERROR") for r in rows):
        msg = "Flutter runner reported done.success=false without individual failure rows"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Runner completion status", "ERROR", category="Runner", details=msg))

    if exit_code is not None and exit_code != 0 and not any(r["status"] in ("FAIL", "ERROR") for r in rows):
        msg = f"Non-zero process exit code ({exit_code}) with no recorded failure"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Process exit code check", "ERROR", category="Runner", details=msg))

    if not rows:
        msg = "Empty test execution: 0 test cases recorded"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), "flutter_test", "Test execution check", "ERROR", category="Runner", details=msg))

    if expected_suites:
        seen_suites = {r["suite"] for r in rows if r["status"] in ("PASS", "FAIL", "ERROR", "SKIPPED")}
        for exp in expected_suites:
            exp_name = Path(exp).name
            if exp_name not in seen_suites:
                msg = f"Expected suite not executed: {exp_name}"
                diagnostics.append(msg)
                rows.append(_make_row(next_id(), exp_name, f"Missing expected suite ({exp_name})", "NOT RUN", category="Suite Gate", details=msg))

    if not allow_skipped:
        skipped_count = sum(1 for r in rows if r["status"] == "SKIPPED")
        if skipped_count > 0:
            diagnostics.append(f"Unexpected skipped test(s) in Flutter suite: {skipped_count}")

    return rows, diagnostics


def parse_jest_json(
    path: Path,
    prefix: str,
    suite_label: str = "jest",
    exit_code: int | None = None,
    expected_suites: list[str] | None = None,
    allow_skipped: bool = False,
) -> tuple[list[dict], list[str]]:
    """Parse Jest --json output including suite-level compile/runtime errors."""
    diagnostics: list[str] = []
    rows: list[dict] = []

    def next_id() -> str:
        return f"{prefix}-{len(rows) + 1:03d}"

    if not path.is_file():
        status = "ERROR" if (exit_code is not None and exit_code != 0) else "NOT RUN"
        msg = f"Missing Jest output: {path}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, f"{suite_label} output", status, category="Jest", details=msg))
        return rows, diagnostics

    raw_text = path.read_text(encoding="utf-8", errors="replace")
    if not raw_text.strip():
        msg = f"Empty Jest output: {path}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, f"{suite_label} output", "ERROR", category="Jest", details=msg))
        return rows, diagnostics

    try:
        data = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        msg = f"Malformed Jest JSON ({path.name}): {exc}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, "Jest JSON integrity", "ERROR", category="Jest", details=msg))
        return rows, diagnostics

    if not isinstance(data, dict):
        msg = f"Invalid Jest JSON root type: {type(data).__name__}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, "Jest JSON structure", "ERROR", category="Jest", details=msg))
        return rows, diagnostics

    for sr in data.get("testResults", []):
        suite_name = Path(sr.get("name", "") or suite_label).name
        assertions = sr.get("assertionResults", []) or []
        sr_status = str(sr.get("status", "")).lower()
        sr_msg = str(sr.get("message", "")).strip()

        if sr_status == "failed" and not assertions:
            msg = f"Suite-level compile/runtime error in {suite_name}: {sr_msg[:250]}"
            diagnostics.append(msg)
            rows.append(_make_row(next_id(), suite_name, f"Suite load/compile failure ({suite_name})", "ERROR", category="Compile/Load", details=msg))
            continue

        for a in assertions:
            st_raw = str(a.get("status", "failed")).lower()
            if st_raw == "passed":
                status = "PASS"
            elif st_raw in ("pending", "skipped", "todo", "disabled"):
                status = "SKIPPED"
            elif st_raw == "failed":
                status = "FAIL"
            else:
                status = "ERROR"
            rows.append(
                _make_row(
                    next_id(),
                    suite_name,
                    str(a.get("fullName", a.get("title", "Unnamed test"))),
                    status,
                    duration=a.get("duration") or 0,
                    category="Jest",
                )
            )

    runtime_err_suites = int(data.get("numRuntimeErrorTestSuites") or 0)
    if (runtime_err_suites > 0 or data.get("success") is False) and not any(
        r["status"] in ("FAIL", "ERROR") for r in rows
    ):
        msg = f"Jest reported failure (success={data.get('success')}, numRuntimeErrorTestSuites={runtime_err_suites})"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, "Jest runner status", "ERROR", category="Runner", details=msg))

    if exit_code is not None and exit_code != 0 and not any(r["status"] in ("FAIL", "ERROR") for r in rows):
        msg = f"Non-zero Jest process exit code ({exit_code})"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, "Jest exit code check", "ERROR", category="Runner", details=msg))

    if not rows:
        msg = f"No Jest test results recorded in {path.name}"
        diagnostics.append(msg)
        rows.append(_make_row(next_id(), suite_label, "Jest execution check", "ERROR", category="Runner", details=msg))

    if expected_suites:
        seen_suites = {r["suite"] for r in rows if r["status"] in ("PASS", "FAIL", "ERROR", "SKIPPED")}
        for exp in expected_suites:
            exp_name = Path(exp).name
            if exp_name not in seen_suites:
                msg = f"Expected Jest suite not executed: {exp_name}"
                diagnostics.append(msg)
                rows.append(_make_row(next_id(), exp_name, f"Missing expected suite ({exp_name})", "NOT RUN", category="Suite Gate", details=msg))

    if not allow_skipped:
        skipped_count = sum(1 for r in rows if r["status"] == "SKIPPED")
        if skipped_count > 0:
            diagnostics.append(f"Unexpected skipped test(s) in {suite_label}: {skipped_count}")

    return rows, diagnostics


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
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        if line.startswith("| SEC-"):
            parts = [p.strip() for p in line.strip("|").split("|")]
            if len(parts) >= 6:
                rows.append(parts[:6])
    return rows


def style_header(ws, ncols: int) -> None:
    font = Font(bold=True, color="FFFFFF")
    fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")
    for c in range(1, ncols + 1):
        cell = ws.cell(1, c)
        cell.font = font
        cell.fill = fill
    ws.freeze_panes = "A2"


def count_statuses(rows: list[dict]) -> dict[str, int]:
    counts = {s: 0 for s in VALID_STATUSES}
    for r in rows:
        st = r.get("status", "ERROR")
        counts[st if st in counts else "ERROR"] += 1
    return counts


def evaluate_suite_gate(
    counts: dict[str, int],
    exit_code: int | None = None,
    allow_skipped: bool = False,
) -> str:
    if counts["FAIL"] > 0 or counts["ERROR"] > 0 or counts["BLOCKED"] > 0 or counts["NOT RUN"] > 0:
        return "FAIL"
    if not allow_skipped and counts["SKIPPED"] > 0:
        return "FAIL"
    if exit_code is not None and exit_code != 0:
        return "FAIL"
    if counts["PASS"] == 0:
        return "FAIL"
    return "PASS"


def generate_report(
    qa_dir: Path,
    out_xlsx: Path,
    meta_path: Path | None = None,
    lcov_path: Path = Path("coverage/lcov.info"),
    sec_path: Path = Path("docs/CRYPTAF_SECURITY_FINDINGS_REPORT.md"),
    allow_skipped: bool = False,
) -> tuple[int, dict]:
    meta: dict = {}
    resolved_meta = meta_path or (qa_dir / "qa_run_meta.json")
    if resolved_meta.is_file():
        try:
            meta = json.loads(resolved_meta.read_text(encoding="utf-8"))
        except Exception as exc:
            meta = {"meta_error": f"Failed to parse {resolved_meta}: {exc}"}

    exit_codes = meta.get("exit_codes", {}) if isinstance(meta.get("exit_codes"), dict) else {}
    expected = meta.get("expected_suites", {}) if isinstance(meta.get("expected_suites"), dict) else {}

    flt_rows, flt_diag = parse_flutter_ndjson(
        qa_dir / "flutter_test_results.json",
        exit_code=exit_codes.get("flutter_tests"),
        expected_suites=expected.get("flutter_tests"),
        allow_skipped=allow_skipped,
    )
    fs_rows, fs_diag = parse_jest_json(
        qa_dir / "firestore_rules_results.json",
        "FSR",
        suite_label="firestore_rules.test.js",
        exit_code=exit_codes.get("firestore_rules"),
        expected_suites=expected.get("firestore_rules"),
        allow_skipped=allow_skipped,
    )
    em_rows, em_diag = parse_jest_json(
        qa_dir / "emergency_script_results.json",
        "EMS",
        suite_label="check-emergency-status.test.js",
        exit_code=exit_codes.get("emergency_script"),
        expected_suites=expected.get("emergency_script"),
        allow_skipped=allow_skipped,
    )
    sec_rows = parse_security_findings(sec_path)
    cov_pct = parse_lcov_pct(lcov_path)

    out_xlsx.parent.mkdir(parents=True, exist_ok=True)
    wb = openpyxl.Workbook()
    ws_sum = wb.active
    ws_sum.title = "Executive Summary"

    sha = meta.get("commit_sha") or os.environ.get("GITHUB_SHA", "local")
    branch = meta.get("branch") or os.environ.get("GITHUB_REF_NAME", "local")
    run_id = meta.get("run_id") or os.environ.get("GITHUB_RUN_ID", "local")
    repo = meta.get("repository") or os.environ.get("GITHUB_REPOSITORY", "Bagya30/cryptaf")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}" if run_id != "local" else "local"
    ts_utc = meta.get("timestamp_utc") or datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    toolchain = meta.get("toolchain", {}) if isinstance(meta.get("toolchain"), dict) else {}

    ws_sum.append(["Cryptaf QA Test Report", ""])
    ws_sum.append(["Commit SHA", sha])
    ws_sum.append(["Branch", branch])
    ws_sum.append(["CI Run URL", run_url])
    ws_sum.append(["Timestamp (UTC)", ts_utc])
    ws_sum.append(["Flutter Version", toolchain.get("flutter", os.environ.get("FLUTTER_VERSION", "3.22.1"))])
    ws_sum.append(["Node Version", toolchain.get("node", os.environ.get("NODE_VERSION", "unknown"))])
    ws_sum.append(["Python Version", toolchain.get("python", sys.version.split()[0])])
    ws_sum.append(["Line Coverage", cov_pct])
    ws_sum.append([])
    ws_sum.append(["Suite", "Total", "Passed", "Failed", "Error", "Blocked", "Skipped", "Not Run", "Pass %", "Gate"])

    def add_suite_sheet(title: str, headers: list[str], data_rows: list[list]) -> None:
        ws = wb.create_sheet(title=title)
        ws.append(headers)
        style_header(ws, len(headers))
        for r in data_rows:
            ws.append(r)
        ws.auto_filter.ref = f"A1:{openpyxl.utils.get_column_letter(len(headers))}{max(len(data_rows)+1, 2)}"

    add_suite_sheet(
        "Flutter Tests",
        ["Test ID", "File/Suite", "Test Case Name", "Category", "Status", "Duration (ms)", "Details"],
        [[r["id"], r["suite"], r["name"], r["category"], r["status"], r["duration"], r["details"]] for r in flt_rows],
    )
    add_suite_sheet(
        "Firestore Rules Tests",
        ["Test ID", "Suite", "Test Case Name", "Status", "Duration (ms)", "Details"],
        [[r["id"], r["suite"], r["name"], r["status"], r["duration"], r["details"]] for r in fs_rows],
    )
    add_suite_sheet(
        "Emergency Script Tests",
        ["Test ID", "Suite", "Test Case Name", "Status", "Duration (ms)", "Details"],
        [[r["id"], r["suite"], r["name"], r["status"], r["duration"], r["details"]] for r in em_rows],
    )
    add_suite_sheet(
        "Security Findings",
        ["ID", "Severity", "Component", "Evidence", "Status", "Recommendation"],
        sec_rows,
    )

    steps_meta = meta.get("steps", []) if isinstance(meta.get("steps"), list) else []
    if steps_meta or flt_diag or fs_diag or em_diag:
        diag_rows = []
        for s in steps_meta:
            diag_rows.append([
                "Step",
                str(s.get("name", "")),
                str(s.get("command", "")),
                str(s.get("exit_code", "")),
                str(s.get("status", "")),
            ])
        for src, diags in [("Flutter", flt_diag), ("Firestore Rules", fs_diag), ("Emergency Script", em_diag)]:
            for d in diags:
                diag_rows.append(["Diagnostic", src, "", "", d])
        add_suite_sheet(
            "Execution & Diagnostics",
            ["Kind", "Target", "Command", "Exit Code", "Message / Status"],
            diag_rows,
        )

    suites = [
        ("Flutter Tests", flt_rows, exit_codes.get("flutter_tests")),
        ("Firestore Rules Tests", fs_rows, exit_codes.get("firestore_rules")),
        ("Emergency Script Tests", em_rows, exit_codes.get("emergency_script")),
    ]

    grand_counts = {s: 0 for s in VALID_STATUSES}
    grand_total = 0
    overall_gate = "PASS"
    suite_summaries: dict[str, dict] = {}

    for name, rows, ec in suites:
        c = count_statuses(rows)
        tot = len(rows)
        pct = f"{(c['PASS'] / tot * 100):.1f}%" if tot else "0.0%"
        gate = evaluate_suite_gate(c, exit_code=ec, allow_skipped=allow_skipped)
        if gate != "PASS":
            overall_gate = "FAIL"
        ws_sum.append([name, tot, c["PASS"], c["FAIL"], c["ERROR"], c["BLOCKED"], c["SKIPPED"], c["NOT RUN"], pct, gate])
        suite_summaries[name] = {"total": tot, **c, "pass_pct": pct, "gate": gate}
        grand_total += tot
        for s in VALID_STATUSES:
            grand_counts[s] += c[s]

    if meta.get("meta_error"):
        overall_gate = "FAIL"
    for step_name, ec in exit_codes.items():
        if ec is not None and ec != 0:
            overall_gate = "FAIL"

    g_pct = f"{(grand_counts['PASS'] / grand_total * 100):.1f}%" if grand_total else "0.0%"
    ws_sum.append([
        "GRAND TOTAL",
        grand_total,
        grand_counts["PASS"],
        grand_counts["FAIL"],
        grand_counts["ERROR"],
        grand_counts["BLOCKED"],
        grand_counts["SKIPPED"],
        grand_counts["NOT RUN"],
        g_pct,
        overall_gate,
    ])

    wb.save(out_xlsx)

    sev_counts: dict[str, int] = {}
    for sr in sec_rows:
        sev = sr[1]
        sev_counts[sev] = sev_counts.get(sev, 0) + 1
    sev_str = ", ".join(f"{k}: {v}" for k, v in sev_counts.items()) if sev_counts else "None"

    md_lines = [
        "## Cryptaf QA Suite Summary",
        "",
        "| Suite Name | Total | Passed | Failed | Error | Blocked | Skipped | Not Run | Pass % | Gate |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |",
    ]
    for name, _, _ in suites:
        s = suite_summaries[name]
        md_lines.append(
            f"| {name} | {s['total']} | {s['PASS']} | {s['FAIL']} | {s['ERROR']} | {s['BLOCKED']} | {s['SKIPPED']} | {s['NOT RUN']} | {s['pass_pct']} | {s['gate']} |"
        )
    md_lines.append(
        f"| **Grand Total** | **{grand_total}** | **{grand_counts['PASS']}** | **{grand_counts['FAIL']}** | **{grand_counts['ERROR']}** | **{grand_counts['BLOCKED']}** | **{grand_counts['SKIPPED']}** | **{grand_counts['NOT RUN']}** | **{g_pct}** | **{overall_gate}** |"
    )
    md_lines.append("")
    md_lines.append(f"- **Commit SHA:** `{sha}` (`{branch}`)")
    md_lines.append(f"- **Line Coverage:** {cov_pct}")
    md_lines.append(f"- **Security Findings:** {sev_str}")
    summary_md = "\n".join(md_lines) + "\n"

    gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh_summary:
        with open(gh_summary, "a", encoding="utf-8") as f:
            f.write(summary_md)

    return (0 if overall_gate == "PASS" else 1), {
        "overall_gate": overall_gate,
        "grand_total": grand_total,
        "grand_counts": grand_counts,
        "suites": suite_summaries,
        "diagnostics": flt_diag + fs_diag + em_diag,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate Cryptaf QA Excel report and enforce gate.")
    parser.add_argument("--qa-dir", type=Path, default=Path("qa_artifacts"))
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--meta", type=Path, default=None)
    parser.add_argument("--allow-skipped", action="store_true")
    args = parser.parse_args(argv)

    out_xlsx = args.out or (args.qa_dir / "Cryptaf_QA_Test_Report.xlsx")
    rc, info = generate_report(
        qa_dir=args.qa_dir,
        out_xlsx=out_xlsx,
        meta_path=args.meta,
        allow_skipped=args.allow_skipped,
    )
    print(
        f"Generated {out_xlsx}: Gate={info['overall_gate']} "
        f"Passed={info['grand_counts']['PASS']}/{info['grand_total']}"
    )
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
