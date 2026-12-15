#!/usr/bin/env python3
"""Compile per-job JSON results into E2E-Master-Excel-Report.xlsx and $GITHUB_STEP_SUMMARY."""

import json
import os
import sys
from pathlib import Path
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment

EXPECTED_ARTIFACTS = [
    ("selenium-web-report", "Selenium Web Tests"),
    ("appium-android-report", "Appium Android Tests"),
    ("unit-test-report", "Unit API Tests"),
    ("validation-test-report", "Validation Tests"),
    ("deployment-test-report", "Deployment Status Tests"),
    ("load-test-report", "Load Performance Tests"),
    ("vulnerability-test-report", "Vulnerability Tests"),
    ("full-e2e-report", "Full E2E Tests"),
]

COLUMNS = [
    "Test ID",
    "Module",
    "Scenario",
    "Preconditions",
    "Test input",
    "Expected result",
    "Actual result",
    "Status",
    "Source commit",
    "Environment",
    "Execution time",
    "Evidence",
    "Defect ID",
]

VALID_STATUSES = {"PASS", "FAIL", "BLOCKED", "SKIPPED", "NOT RUN", "N/A"}


def load_job_results(artifacts_dir: Path, artifact_name: str) -> list[dict]:
    job_dir = artifacts_dir / artifact_name
    if not job_dir.is_dir():
        raise FileNotFoundError(f"Missing artifact directory: {job_dir}")
    json_files = sorted(job_dir.glob("*_results.json"))
    if not json_files:
        raise FileNotFoundError(f"No *_results.json result files found in: {job_dir}")
    rows = []
    for jf in json_files:
        try:
            with jf.open("r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception as exc:
            raise ValueError(f"Failed to parse {jf}: {exc}") from exc
        if not isinstance(data, list):
            raise ValueError(f"Expected JSON array in {jf}, got {type(data).__name__}")
        for item in data:
            status = str(item.get("Status", "")).upper().strip()
            if status not in VALID_STATUSES:
                raise ValueError(f"Invalid Status '{status}' in {jf} for {item.get('Test ID')}")
            item["Status"] = status
            rows.append(item)
    if not rows:
        raise ValueError(f"Empty results in {job_dir}")
    return rows


def main() -> int:
    artifacts_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "artifacts")
    out_xlsx = Path(sys.argv[2] if len(sys.argv) > 2 else "E2E-Master-Excel-Report.xlsx")

    wb = openpyxl.Workbook()
    summary_ws = wb.active
    summary_ws.title = "Summary"

    header_font = Font(bold=True, color="FFFFFF")
    header_fill = PatternFill(start_color="1F4E78", end_color="1F4E78", fill_type="solid")

    summary_rows = []
    totals = {"Total": 0, "PASS": 0, "FAIL": 0, "BLOCKED": 0, "SKIPPED": 0, "NOT RUN": 0, "N/A": 0}

    for artifact_name, sheet_name in EXPECTED_ARTIFACTS:
        rows = load_job_results(artifacts_dir, artifact_name)
        ws = wb.create_sheet(title=sheet_name[:31])
        ws.append(COLUMNS)
        for col_idx in range(1, len(COLUMNS) + 1):
            cell = ws.cell(1, col_idx)
            cell.font = header_font
            cell.fill = header_fill

        counts = {"PASS": 0, "FAIL": 0, "BLOCKED": 0, "SKIPPED": 0, "NOT RUN": 0, "N/A": 0}
        for item in rows:
            ws.append([item.get(c, "") for c in COLUMNS])
            counts[item["Status"]] += 1

        total_excl_na = len(rows) - counts["N/A"]
        executed = counts["PASS"] + counts["FAIL"]
        pass_rate = f"{counts['PASS']}/{executed} ({(counts['PASS']/executed*100):.1f}%)" if executed else "0/0 (N/A)"
        exec_rate = f"{executed}/{total_excl_na} ({(executed/total_excl_na*100):.1f}%)" if total_excl_na else "0/0 (N/A)"

        summary_rows.append((
            sheet_name, total_excl_na, counts["PASS"], counts["FAIL"],
            counts["BLOCKED"], counts["SKIPPED"], counts["NOT RUN"], counts["N/A"],
            pass_rate, exec_rate, artifact_name
        ))
        totals["Total"] += total_excl_na
        for k in counts:
            totals[k] += counts[k]

    summary_headers = [
        "Job", "Total (excl. N/A)", "Passed", "Failed", "Blocked",
        "Skipped", "Not Run", "N/A", "Passed / Executed", "Executed / Total", "Artifact"
    ]
    summary_ws.append(summary_headers)
    for col_idx in range(1, len(summary_headers) + 1):
        cell = summary_ws.cell(1, col_idx)
        cell.font = header_font
        cell.fill = header_fill

    for sr in summary_rows:
        summary_ws.append(list(sr))

    tot_exec = totals["PASS"] + totals["FAIL"]
    tot_pass_rate = f"{totals['PASS']}/{tot_exec} ({(totals['PASS']/tot_exec*100):.1f}%)" if tot_exec else "0/0 (N/A)"
    tot_exec_rate = f"{tot_exec}/{totals['Total']} ({(tot_exec/totals['Total']*100):.1f}%)" if totals["Total"] else "0/0 (N/A)"
    summary_ws.append([
        "TOTAL", totals["Total"], totals["PASS"], totals["FAIL"],
        totals["BLOCKED"], totals["SKIPPED"], totals["NOT RUN"], totals["N/A"],
        tot_pass_rate, tot_exec_rate, "E2E-Master-Excel-Report"
    ])

    wb.save(out_xlsx)

    md_lines = [
        "## 📊 Cryptaf E2E QA Master Summary",
        "",
        "| Job | Total | Passed | Failed | Blocked | Skipped | Not Run | Passed / Executed | Executed / Total |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for sr in summary_rows:
        md_lines.append(f"| {sr[0]} | {sr[1]} | {sr[2]} | {sr[3]} | {sr[4]} | {sr[5]} | {sr[6]} | {sr[8]} | {sr[9]} |")
    md_lines.append(
        f"| **TOTAL** | **{totals['Total']}** | **{totals['PASS']}** | **{totals['FAIL']}** | "
        f"**{totals['BLOCKED']}** | **{totals['SKIPPED']}** | **{totals['NOT RUN']}** | "
        f"**{tot_pass_rate}** | **{tot_exec_rate}** |"
    )
    summary_md = "\n".join(md_lines) + "\n"
    print(summary_md)

    gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh_summary:
        with open(gh_summary, "a", encoding="utf-8") as f:
            f.write(summary_md)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
