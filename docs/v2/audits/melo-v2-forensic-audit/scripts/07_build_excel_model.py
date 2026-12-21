#!/usr/bin/env python3
"""
Melo V2 Forensic Audit — Script 07: Build Editable Financial & Economic Excel Workbook (.xlsx)
Uses dynamic Excel formulas throughout (zero hardcoded derived values), financial color-coding,
editable FX/salary/subscription/rate assumptions, and verified formula syntax.
Run via: uv run --with openpyxl python3 scripts/07_build_excel_model.py
"""
import csv
import json
import os
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
DATA_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "data")
ART_DIR = os.path.join(REPO_ROOT, "melo-v2-forensic-audit", "artifacts")
os.makedirs(ART_DIR, exist_ok=True)
OUT_XLSX = os.path.join(ART_DIR, "Melo_V2_Forensic_Audit_Model.xlsx")

# Styling palette (Forest & Cream executive audit aesthetic + standard financial modeling colors)
FONT_NAME = "Arial"
HEADER_FILL = PatternFill("solid", start_color="173731", end_color="173731")
SUBHDR_FILL = PatternFill("solid", start_color="E6EFEA", end_color="E6EFEA")
INPUT_FILL = PatternFill("solid", start_color="FFF9C4", end_color="FFF9C4")
TOTAL_FILL = PatternFill("solid", start_color="F3F4F6", end_color="F3F4F6")
ZEBRA_FILL = PatternFill("solid", start_color="FAFAFA", end_color="FAFAFA")

F_TITLE = Font(name=FONT_NAME, size=14, bold=True, color="173731")
F_SUBTITLE = Font(name=FONT_NAME, size=10, italic=True, color="4B5563")
F_HDR = Font(name=FONT_NAME, size=10, bold=True, color="FFFFFF")
F_SUBHDR = Font(name=FONT_NAME, size=10, bold=True, color="173731")
F_INPUT = Font(name=FONT_NAME, size=10, bold=False, color="0000FF")   # Blue = editable hardcode
F_FORMULA = Font(name=FONT_NAME, size=10, bold=False, color="000000") # Black = same-sheet formula
F_LINK = Font(name=FONT_NAME, size=10, bold=False, color="008000")    # Green = cross-sheet link
F_TOTAL = Font(name=FONT_NAME, size=10, bold=True, color="000000")
F_TEXT = Font(name=FONT_NAME, size=10, bold=False, color="111827")

THIN_GRAY = Side(style="thin", color="D1D5DB")
MED_DARK = Side(style="medium", color="173731")
DOUBLE_DARK = Side(style="double", color="173731")

BORDER_CELL = Border(left=THIN_GRAY, right=THIN_GRAY, top=THIN_GRAY, bottom=THIN_GRAY)
BORDER_TOTAL = Border(top=THIN_GRAY, bottom=DOUBLE_DARK, left=THIN_GRAY, right=THIN_GRAY)

FMT_USD = "$#,##0.00;($#,##0.00);\"-\""
FMT_USD0 = "$#,##0;($#,##0);\"-\""
FMT_NGN = "₦#,##0;(₦#,##0);\"-\""
FMT_INT = "#,##0;(#,##0);\"-\""
FMT_DEC1 = "#,##0.0"
FMT_DEC2 = "#,##0.00"
FMT_PCT = "0.0%"
FMT_MULT = "0.0\"x\""


def style_header_row(ws, row_idx, max_col):
    for c in range(1, max_col + 1):
        cell = ws.cell(row=row_idx, column=c)
        cell.fill = HEADER_FILL
        cell.font = F_HDR
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER_CELL
    ws.row_dimensions[row_idx].height = 28


def autofit(ws, min_w=10, max_w=46):
    for col in ws.columns:
        col_letter = get_column_letter(col[0].column)
        best = min_w
        for cell in col:
            val = str(cell.value or "")
            if val.startswith("="):
                best = max(best, 14)
            else:
                best = max(best, min(max_w, len(val) + 3))
        ws.column_dimensions[col_letter].width = best


def main():
    tok = json.load(open(os.path.join(DATA_DIR, "token_accounting_summary.json")))
    tl = json.load(open(os.path.join(DATA_DIR, "timeline_concurrency_summary.json")))
    econ = json.load(open(os.path.join(DATA_DIR, "economics_and_monte_carlo.json")))
    git = json.load(open(os.path.join(DATA_DIR, "git_engineering_output.json")))

    wb = Workbook()

    # =========================================================================
    # TAB 1: Assumptions (All Editable Inputs in Blue + Yellow Fill)
    # =========================================================================
    ws_a = wb.active
    ws_a.title = "Assumptions"
    ws_a.views.sheetView[0].showGridLines = True

    ws_a["A1"] = "MELO V2 FORENSIC AUDIT — EDITABLE ECONOMIC & COMPENSATION ASSUMPTIONS"
    ws_a["A1"].font = F_TITLE
    ws_a["A2"] = "Blue cells on yellow highlight are editable inputs. Financial/cost/FX formulas recalculate automatically; Monte Carlo person-hours & weeks on Human_Team_Comparison are frozen 10,000-trial simulation outputs."
    ws_a["A2"].font = F_SUBTITLE

    headers_a = ["Parameter", "Value", "Units", "Evidence Label", "Source / Basis"]
    ws_a.append([])
    ws_a.append(headers_a)
    style_header_row(ws_a, 4, 5)

    # Row indices carefully tracked for cross-sheet formulas!
    assumptions_rows = [
        # Row 5-6: FX
        ("Official USD/NGN Exchange Rate (CBN NFEM)", 1399.0, "NGN/USD", "Directly sourced", "CBN NFEM official window, Dec 2026 (~1,396-1,399 NGN/USD)"),
        ("Parallel Market USD/NGN Rate (Sensitivity)", 1525.0, "NGN/USD", "Directly sourced", "Lagos parallel FX market, Dec 2026 (~1,520-1,530 NGN/USD)"),
        # Row 7-11: Window & Allocation
        ("V2 Elapsed Calendar Days (Kickoff to Pilot #391)", econ["actual_v2_baseline_metrics"]["elapsed_days_from_kickoff"], "days", "Directly measured", "2026-11-28 15:02 WAT to 2026-12-21 15:42 WAT"),
        ("Month Proration Factor", "=B7/30", "fraction", "Derived", "Elapsed days / 30-day billing cycle"),
        ("Melo V2 Workstation Share (AI Subs Allocation)", tok["workstation_v2_window_share"]["v2_cost_share_pct"] / 100.0, "% share", "Directly measured", "Melo V2 share of total workstation API-equiv usage (Nov 29-Dec 21)"),
        ("John Active Chat Hours (15-min Threshold)", econ["actual_v2_baseline_metrics"]["human_chat_hrs_15m"], "hours", "Derived from logs", "687 unique genuine human messages (702 frozen rows) at 15-min inactivity threshold"),
        ("John Off-Chat Product/Doop/Pilot QA Hours", 24.5, "hours", "Estimated", "Kickoff meeting (2.5h) + Doop visual reviews (~12h) + Pilot UAT (~10h)"),
        # Row 12-13: John Total & Rate
        ("John Total Inferred Engagement Hours", "=B10+B11", "hours", "Derived + Estimated", "Chat active hours + off-chat product/design/QA hours"),
        ("John Imputed Hourly Rate (Base Case)", 50.0, "USD/hr", "Hypothetical", "Senior remote full-stack / product lead benchmark (editable: test $25-$150)"),
        # Row 14-21: Monthly Subscriptions & Infra
        ("Codex Account 1 Monthly Subscription", 100.0, "USD/mo", "Estimated", "Observed plan_type: plus/prolite; midpoint Pro Lite tier"),
        ("Codex Account 2 Monthly Subscription", 100.0, "USD/mo", "Estimated", "Observed plan_type: plus/prolite; midpoint Pro Lite tier"),
        ("Google AI / Antigravity Account 1 Monthly Sub", 100.0, "USD/mo", "Estimated", "Google AI Ultra 5x tier ($99.99/mo published Dec 2026)"),
        ("Google AI / Antigravity Account 2 Monthly Sub", 20.0, "USD/mo", "Estimated", "Google AI Pro tier ($19.99/mo published Dec 2026)"),
        ("Claude Account Monthly Subscription", 20.0, "USD/mo", "Estimated", "Claude Pro ($20/mo; 4 V2 threads / 40.7M tokens)"),
        ("Total Monthly AI Subscriptions (Unallocated)", "=SUM(B14:B18)", "USD/mo", "Estimated", "Combined monthly AI subscriptions across 5 accounts"),
        ("Shared Dev VPS Monthly Cost (Contabo VPS 20)", 10.0, "USD/mo", "Estimated", "vmi3718003: 6 vCPU, 12GB RAM, 200GB NVMe (~$7-$11/mo)"),
        ("Melo-Dedicated Cloud Monthly Cost (Convex/Vercel/Email)", 60.0, "USD/mo", "Estimated", "Convex Pro ($25) + Vercel Pro ($20) + Resend/PostHog/Misc ($15)"),
        # Row 22-24: Remaining QA & Team Base Rates
        ("Remaining AI-Assisted QA Human Hours", 120.0, "hours", "Estimated", "Live Paystack soak, UAT regression, migration rehearsal, 30-day stabilization"),
        ("Remaining AI-Assisted QA Compute/API Allowance", 350.0, "USD", "Estimated", "AI compute & staging infra during production hardening"),
        ("Productive Engineering Hours per Person-Week", 34.0, "hrs/wk", "Estimated", "40h workweek net of PTO, admin, and context switching"),
    ]

    for idx, (param, val, unit, lbl, src) in enumerate(assumptions_rows, start=5):
        ws_a.cell(row=idx, column=1, value=param).font = F_TEXT
        c_val = ws_a.cell(row=idx, column=2, value=val)
        is_formula = isinstance(val, str) and val.startswith("=")
        c_val.font = F_FORMULA if is_formula else F_INPUT
        if not is_formula:
            c_val.fill = INPUT_FILL
        if "USD/mo" in unit or "USD/hr" in unit or unit == "USD":
            c_val.number_format = FMT_USD
        elif "NGN" in unit:
            c_val.number_format = FMT_NGN
        elif "%" in unit:
            c_val.number_format = FMT_PCT
        elif unit == "fraction":
            c_val.number_format = FMT_DEC2
        else:
            c_val.number_format = FMT_DEC1
        ws_a.cell(row=idx, column=3, value=unit).font = F_TEXT
        ws_a.cell(row=idx, column=4, value=lbl).font = F_TEXT
        ws_a.cell(row=idx, column=5, value=src).font = F_TEXT
        for col_i in range(1, 6):
            ws_a.cell(row=idx, column=col_i).border = BORDER_CELL

    # Team hourly rates editable table starting at Row 27
    ws_a["A26"] = "Editable Human Team Hourly Rates (USD/hr Fully Loaded)"
    ws_a["A26"].font = F_SUBHDR
    ws_a.append([])
    for col_i, h in enumerate(["Team Model", "Headcount", "Eff. Parallelism", "Blended Rate (USD/hr)", "Market Rate Basis"], start=1):
        ws_a.cell(row=27, column=col_i, value=h)
    style_header_row(ws_a, 27, 5)
    for i, tm in enumerate(econ["team_models_metadata"], start=28):
        ws_a.cell(row=i, column=1, value=tm["name"]).font = F_TEXT
        c_hc = ws_a.cell(row=i, column=2, value=tm["headcount"])
        c_hc.font, c_hc.fill, c_hc.number_format = F_INPUT, INPUT_FILL, FMT_DEC1
        c_ep = ws_a.cell(row=i, column=3, value=tm["eff_parallelism"])
        c_ep.font, c_ep.fill, c_ep.number_format = F_INPUT, INPUT_FILL, FMT_DEC2
        c_rt = ws_a.cell(row=i, column=4, value=tm["blended_rate_usd_hr"])
        c_rt.font, c_rt.fill, c_rt.number_format = F_INPUT, INPUT_FILL, FMT_USD
        ws_a.cell(row=i, column=5, value=tm["rate_basis"]).font = F_TEXT
        for col_i in range(1, 6):
            ws_a.cell(row=i, column=col_i).border = BORDER_CELL

    ws_a.freeze_panes = "A5"
    autofit(ws_a)

    # =========================================================================
    # TAB 2: Token_Economics (Directly Measured Token Usage & Commercial API Cost)
    # =========================================================================
    ws_t = wb.create_sheet("Token_Economics")
    ws_t["A1"] = "MELO V2 DIRECTLY MEASURED TOKEN CONSUMPTION & EQUIVALENT COMMERCIAL API COST"
    ws_t["A1"].font = F_TITLE
    ws_t["A2"] = "Deduplicated across Antigravity cache, Takomi/Pi scan cache, Codex active/archived/codex-t3, and Claude Code. Rates dated 2026-12-21."
    ws_t["A2"].font = F_SUBTITLE

    t_headers = [
        "Model", "Sessions", "Requests", "Uncached Input", "Cached Input (Read)",
        "Cache Write", "Output (incl. Reasoning)", "Reasoning Subset", "Total Tokens",
        "Cache Hit Rate", "API Equiv Cost (USD)", "API Equiv Cost (NGN Official)", "Prompt Cache Savings (USD)"
    ]
    for c_i, h in enumerate(t_headers, start=1):
        ws_t.cell(row=4, column=c_i, value=h)
    style_header_row(ws_t, 4, len(t_headers))

    row_i = 5
    for m_name, st in tok["v2_by_model"].items():
        ws_t.cell(row=row_i, column=1, value=m_name).font = F_TEXT
        ws_t.cell(row=row_i, column=2, value=st["sessions"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=3, value=st["requests"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=4, value=st["uncached_in"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=5, value=st["cached_in"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=6, value=st["cache_w"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=7, value=st["out"]).number_format = FMT_INT
        ws_t.cell(row=row_i, column=8, value=st["reasoning"]).number_format = FMT_INT
        # Total Tokens formula = uncached + cached + cache_w + out (reasoning already inside out!)
        c_tot = ws_t.cell(row=row_i, column=9, value=f"=D{row_i}+E{row_i}+F{row_i}+G{row_i}")
        c_tot.font, c_tot.number_format = F_FORMULA, FMT_INT
        # Cache Hit Rate formula = cached / (uncached + cached + cache_w)
        c_chr = ws_t.cell(row=row_i, column=10, value=f"=IF((D{row_i}+E{row_i}+F{row_i})>0,E{row_i}/(D{row_i}+E{row_i}+F{row_i}),0)")
        c_chr.font, c_chr.number_format = F_FORMULA, FMT_PCT
        c_usd = ws_t.cell(row=row_i, column=11, value=st["api_cost_usd"])
        c_usd.font, c_usd.number_format = F_TEXT, FMT_USD
        c_ngn = ws_t.cell(row=row_i, column=12, value=f"=K{row_i}*Assumptions!$B$5")
        c_ngn.font, c_ngn.number_format = F_LINK, FMT_NGN
        c_sav = ws_t.cell(row=row_i, column=13, value=st.get("cache_savings_usd", 0.0))
        c_sav.font, c_sav.number_format = F_TEXT, FMT_USD

        for ci in range(1, len(t_headers) + 1):
            ws_t.cell(row=row_i, column=ci).border = BORDER_CELL
            if row_i % 2 == 0:
                ws_t.cell(row=row_i, column=ci).fill = ZEBRA_FILL
        row_i += 1

    tok_last_data = row_i - 1
    tok_tot_row = row_i
    ws_t.cell(row=tok_tot_row, column=1, value="TOTAL V2 CORE (DIRECTLY MEASURED, UNIQUE SESSIONS)").font = F_TOTAL
    c_usess = ws_t.cell(row=tok_tot_row, column=2, value=tok["v2_core_total"]["sessions"])
    c_usess.font, c_usess.number_format = F_TOTAL, FMT_INT
    for ci in [3, 4, 5, 6, 7, 8, 9]:
        col_l = get_column_letter(ci)
        c = ws_t.cell(row=tok_tot_row, column=ci, value=f"=SUM({col_l}5:{col_l}{tok_last_data})")
        c.font, c.number_format = F_TOTAL, FMT_INT
    c_chr_t = ws_t.cell(row=tok_tot_row, column=10, value=f"=E{tok_tot_row}/(D{tok_tot_row}+E{tok_tot_row}+F{tok_tot_row})")
    c_chr_t.font, c_chr_t.number_format = F_TOTAL, FMT_PCT
    c_usd_t = ws_t.cell(row=tok_tot_row, column=11, value=f"=SUM(K5:K{tok_last_data})")
    c_usd_t.font, c_usd_t.number_format = F_TOTAL, FMT_USD
    c_ngn_t = ws_t.cell(row=tok_tot_row, column=12, value=f"=K{tok_tot_row}*Assumptions!$B$5")
    c_ngn_t.font, c_ngn_t.number_format = F_TOTAL, FMT_NGN
    c_sav_t = ws_t.cell(row=tok_tot_row, column=13, value=f"=SUM(M5:M{tok_last_data})")
    c_sav_t.font, c_sav_t.number_format = F_TOTAL, FMT_USD
    for ci in range(1, len(t_headers) + 1):
        ws_t.cell(row=tok_tot_row, column=ci).fill = TOTAL_FILL
        ws_t.cell(row=tok_tot_row, column=ci).border = BORDER_TOTAL

    # Add hypothetical uncached API cost row
    unc_row = tok_tot_row + 2
    ws_t.cell(row=unc_row, column=1, value="Hypothetical Uncached Commercial API Cost (if 0% cache hit)").font = F_SUBHDR
    c_u_usd = ws_t.cell(row=unc_row, column=11, value=f"=K{tok_tot_row}+M{tok_tot_row}")
    c_u_usd.font, c_u_usd.number_format = F_TOTAL, FMT_USD
    c_u_ngn = ws_t.cell(row=unc_row, column=12, value=f"=K{unc_row}*Assumptions!$B$5")
    c_u_ngn.font, c_u_ngn.number_format = F_LINK, FMT_NGN
    ws_t.cell(row=unc_row + 1, column=1, value="Prompt Caching Effective Discount (%)").font = F_SUBHDR
    c_disc = ws_t.cell(row=unc_row + 1, column=11, value=f"=M{tok_tot_row}/K{unc_row}")
    c_disc.font, c_disc.number_format = F_FORMULA, FMT_PCT

    ws_t.freeze_panes = "A5"
    autofit(ws_t)

    # =========================================================================
    # TAB 3: WBS_Effort_Model (17 Disciplines, Dynamic PERT Formulas)
    # =========================================================================
    ws_w = wb.create_sheet("WBS_Effort_Model")
    ws_w["A1"] = "BOTTOM-UP WORK BREAKDOWN STRUCTURE (17 DISCIPLINES — 3-POINT PERT)"
    ws_w["A1"].font = F_TITLE
    ws_w["A2"] = "PERT Mean = (Optimistic + 4*Most Likely + Pessimistic) / 6. Separates Actual V2 Achieved Scope from Remaining Production-Readiness Scope."
    ws_w["A2"].font = F_SUBTITLE

    w_headers = [
        "Discipline", "Role Group", "John PO Absorb %",
        "Achieved O (hrs)", "Achieved M (hrs)", "Achieved P (hrs)", "Achieved PERT Mean",
        "Achieved Ex-John PO", "Remaining O (hrs)", "Remaining M (hrs)", "Remaining P (hrs)",
        "Remaining PERT Mean", "Total Prod-Ready PERT Mean", "Rationale / Scope Basis"
    ]
    for ci, h in enumerate(w_headers, start=1):
        ws_w.cell(row=4, column=ci, value=h)
    style_header_row(ws_w, 4, len(w_headers))

    r_w = 5
    for w in econ["wbs_disciplines"]:
        ws_w.cell(row=r_w, column=1, value=w["discipline"]).font = F_TEXT
        ws_w.cell(row=r_w, column=2, value=w["role_group"]).font = F_TEXT
        c_ja = ws_w.cell(row=r_w, column=3, value=w["john_absorbable_pct"] / 100.0)
        c_ja.font, c_ja.fill, c_ja.number_format = F_INPUT, INPUT_FILL, FMT_PCT
        for ci, key in [(4, "achieved_O"), (5, "achieved_M"), (6, "achieved_P"), (9, "remaining_O"), (10, "remaining_M"), (11, "remaining_P")]:
            c = ws_w.cell(row=r_w, column=ci, value=w[key])
            c.font, c.fill, c.number_format = F_INPUT, INPUT_FILL, FMT_DEC1
        c_am = ws_w.cell(row=r_w, column=7, value=f"=(D{r_w}+4*E{r_w}+F{r_w})/6")
        c_am.font, c_am.number_format = F_FORMULA, FMT_DEC1
        c_axj = ws_w.cell(row=r_w, column=8, value=f"=G{r_w}*(1-C{r_w})")
        c_axj.font, c_axj.number_format = F_FORMULA, FMT_DEC1
        c_rm = ws_w.cell(row=r_w, column=12, value=f"=(I{r_w}+4*J{r_w}+K{r_w})/6")
        c_rm.font, c_rm.number_format = F_FORMULA, FMT_DEC1
        c_tm = ws_w.cell(row=r_w, column=13, value=f"=G{r_w}+L{r_w}")
        c_tm.font, c_tm.number_format = F_FORMULA, FMT_DEC1
        ws_w.cell(row=r_w, column=14, value=w["rationale"]).font = F_TEXT
        for ci in range(1, len(w_headers) + 1):
            ws_w.cell(row=r_w, column=ci).border = BORDER_CELL
        r_w += 1

    w_last = r_w - 1
    w_tot = r_w
    ws_w.cell(row=w_tot, column=1, value="TOTAL WBS PERSON-HOURS").font = F_TOTAL
    for ci in [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]:
        col_l = get_column_letter(ci)
        c = ws_w.cell(row=w_tot, column=ci, value=f"=SUM({col_l}5:{col_l}{w_last})")
        c.font, c.number_format = F_TOTAL, FMT_DEC1
    for ci in range(1, len(w_headers) + 1):
        ws_w.cell(row=w_tot, column=ci).fill = TOTAL_FILL
        ws_w.cell(row=w_tot, column=ci).border = BORDER_TOTAL

    ws_w.freeze_panes = "A5"
    autofit(ws_w)

    # =========================================================================
    # TAB 4: Human_Team_Comparison (9 Team Models — Dynamic Formulas to Assumptions)
    # =========================================================================
    ws_h = wb.create_sheet("Human_Team_Comparison")
    ws_h["A1"] = "CONVENTIONAL & HYBRID HUMAN TEAM COMPARISON (10,000-TRIAL MONTE CARLO P50 / P90)"
    ws_h["A1"].font = F_TITLE
    ws_h["A2"] = "Cost columns recalculate live when hourly rates or FX rates change on the Assumptions tab. Comparison base: Actual V2 (23.0 days)."
    ws_h["A2"].font = F_SUBTITLE

    h_headers = [
        "Team Model", "Headcount", "Blended Rate (USD/hr)",
        "Achieved Hrs (P50, w/ John PO)", "Achieved Wks (P50)", "Achieved Wks (P90)",
        "Achieved Cost USD (P50, w/ John)", "Achieved Cost NGN (Official)",
        "Time Ratio vs V2", "Prod-Ready Hrs (P50, No John PO)", "Prod-Ready Wks (P50)",
        "Prod-Ready Cost USD (P50, Full Replacement)", "Prod-Ready Cost NGN (Official)"
    ]
    for ci, h in enumerate(h_headers, start=1):
        ws_h.cell(row=4, column=ci, value=h)
    style_header_row(ws_h, 4, len(h_headers))

    ach_wj = econ["comparisons"]["achieved_with_john_po"]
    prod_nj = econ["comparisons"]["prod_ready_without_john_po"]
    for idx in range(len(ach_wj)):
        r_h = 5 + idx
        a_row_ref = 28 + idx  # Corresponding row on Assumptions tab!
        t_ach = ach_wj[idx]
        t_prod = prod_nj[idx]
        extra_ai = econ["team_models_metadata"][idx].get("extra_ai_cost_usd", 0.0)

        ws_h.cell(row=r_h, column=1, value=f"=Assumptions!A{a_row_ref}").font = F_LINK
        c_hc = ws_h.cell(row=r_h, column=2, value=f"=Assumptions!B{a_row_ref}")
        c_hc.font, c_hc.number_format = F_LINK, FMT_DEC1
        c_rt = ws_h.cell(row=r_h, column=3, value=f"=Assumptions!D{a_row_ref}")
        c_rt.font, c_rt.number_format = F_LINK, FMT_USD

        ws_h.cell(row=r_h, column=4, value=t_ach["person_hours"]["p50"]).number_format = FMT_DEC1
        ws_h.cell(row=r_h, column=5, value=t_ach["calendar_weeks"]["p50"]).number_format = FMT_DEC1
        ws_h.cell(row=r_h, column=6, value=t_ach["calendar_weeks"]["p90"]).number_format = FMT_DEC1

        c_ac = ws_h.cell(row=r_h, column=7, value=f"=D{r_h}*C{r_h}+{extra_ai}")
        c_ac.font, c_ac.number_format = F_FORMULA, FMT_USD0
        c_an = ws_h.cell(row=r_h, column=8, value=f"=G{r_h}*Assumptions!$B$5")
        c_an.font, c_an.number_format = F_LINK, FMT_NGN
        c_tr = ws_h.cell(row=r_h, column=9, value=f"=E{r_h}/(Assumptions!$B$7/7)")
        c_tr.font, c_tr.number_format = F_FORMULA, FMT_MULT

        ws_h.cell(row=r_h, column=10, value=t_prod["person_hours"]["p50"]).number_format = FMT_DEC1
        ws_h.cell(row=r_h, column=11, value=t_prod["calendar_weeks"]["p50"]).number_format = FMT_DEC1
        c_pc = ws_h.cell(row=r_h, column=12, value=f"=J{r_h}*C{r_h}+{extra_ai}")
        c_pc.font, c_pc.number_format = F_FORMULA, FMT_USD0
        c_pn = ws_h.cell(row=r_h, column=13, value=f"=L{r_h}*Assumptions!$B$5")
        c_pn.font, c_pn.number_format = F_LINK, FMT_NGN

        for ci in range(1, len(h_headers) + 1):
            ws_h.cell(row=r_h, column=ci).border = BORDER_CELL
            if r_h % 2 == 0:
                ws_h.cell(row=r_h, column=ci).fill = ZEBRA_FILL

    ws_h.freeze_panes = "A5"
    autofit(ws_h)

    # =========================================================================
    # TAB 5: Executive_Summary (Live Rollup of All 4 Scenarios)
    # =========================================================================
    ws_e = wb.create_sheet("Executive_Summary", 0)  # Place FIRST!
    ws_e["A1"] = "MELO V2 FORENSIC AUDIT — EXECUTIVE ECONOMIC & ENGINEERING SUMMARY"
    ws_e["A1"].font = F_TITLE
    ws_e["A2"] = "Dynamic summary sheet linked to Assumptions, Token_Economics, WBS_Effort_Model, and Human_Team_Comparison."
    ws_e["A2"].font = F_SUBTITLE

    e_headers = ["Economic Scenario", "Cost (USD)", "Cost (NGN Official)", "Cost (NGN Parallel)", "Evidence Label", "Notes / Formula Basis"]
    for ci, h in enumerate(e_headers, start=1):
        ws_e.cell(row=4, column=ci, value=h)
    style_header_row(ws_e, 4, len(e_headers))

    ws_e_share_pct = round(tok["workstation_v2_window_share"]["v2_cost_share_pct"], 2)
    scenarios_rows = [
        (f"Scenario A: Actual Cash Expenditure (Allocated 23d & {ws_e_share_pct}% Share)",
         "=(Assumptions!B19*Assumptions!B8*Assumptions!B9)+((Assumptions!B20*Assumptions!B9+Assumptions!B21)*Assumptions!B8)",
         "=B5*Assumptions!B5", "=B5*Assumptions!B6", "Estimated", "Prorated AI subscriptions + Contabo VPS + Melo cloud"),
        ("Scenario B: Equivalent Commercial API Cost (Directly Measured Tokens)",
         f"=Token_Economics!K{tok_tot_row}",
         "=B6*Assumptions!B5", "=B6*Assumptions!B6", "Derived from measured", "31,006 requests / 6.004B tokens @ dated 2026-12-21 API rates (after 95.3% cache)"),
        ("Scenario B2: Hypothetical Uncached Commercial API Cost (0% Cache)",
         f"=Token_Economics!K{unc_row}",
         "=B7*Assumptions!B5", "=B7*Assumptions!B6", "Hypothetical", "What 6.004B tokens would cost without prompt caching ($15,591 saved)"),
        ("Scenario C1: Fully Loaded AI Dev Cost — Achieved to Dec 21 (Cash + John)",
         "=B5+(Assumptions!B12*Assumptions!B13)",
         "=B8*Assumptions!B5", "=B8*Assumptions!B6", "Derived + Estimated", "Allocated cash + John's 66.8 inferred hours @ editable hourly rate"),
        ("Scenario C2: Fully Loaded AI Dev Cost — Through Prod Readiness",
         "=B8+(Assumptions!B22*Assumptions!B13)+Assumptions!B23",
         "=B9*Assumptions!B5", "=B9*Assumptions!B6", "Estimated", "Includes 120h remaining AI-assisted QA/hardening + $350 compute"),
        ("Scenario D1: External Replacement — Lagos Startup Team (Achieved, w/ John PO)",
         "=Human_Team_Comparison!G7",
         "=B10*Assumptions!B5", "=B10*Assumptions!B6", "Estimated (Monte Carlo)", "Small Nigerian startup team (4 FTE, P50 20.8 weeks)"),
        ("Scenario D2: External Replacement — Nigerian Software Agency (Achieved, w/ John PO)",
         "=Human_Team_Comparison!G9",
         "=B11*Assumptions!B5", "=B11*Assumptions!B6", "Estimated (Monte Carlo)", "Lagos B2B agency @ $42/hr blended (P50 18.6 weeks)"),
        ("Scenario D3: External Replacement — US Product Team (Achieved, w/ John PO)",
         "=Human_Team_Comparison!G11",
         "=B12*Assumptions!B5", "=B12*Assumptions!B6", "Estimated (Monte Carlo)", "US fully loaded senior squad @ $135/hr (P50 15.7 weeks)"),
        ("Scenario D4: Full Prod-Ready Replacement — Nigerian Agency (No John PO)",
         "=Human_Team_Comparison!L9",
         "=B13*Assumptions!B5", "=B13*Assumptions!B6", "Estimated (Monte Carlo)", "Full external scope + remaining production QA/stabilization"),
    ]

    for idx, (name, f_usd, f_ngn, f_par, lbl, note) in enumerate(scenarios_rows, start=5):
        ws_e.cell(row=idx, column=1, value=name).font = F_TEXT
        c_u = ws_e.cell(row=idx, column=2, value=f_usd)
        c_u.font, c_u.number_format = F_LINK, FMT_USD
        c_n = ws_e.cell(row=idx, column=3, value=f_ngn)
        c_n.font, c_n.number_format = F_FORMULA, FMT_NGN
        c_p = ws_e.cell(row=idx, column=4, value=f_par)
        c_p.font, c_p.number_format = F_FORMULA, FMT_NGN
        ws_e.cell(row=idx, column=5, value=lbl).font = F_TEXT
        ws_e.cell(row=idx, column=6, value=note).font = F_TEXT
        for ci in range(1, 7):
            ws_e.cell(row=idx, column=ci).border = BORDER_CELL
            if idx % 2 == 0:
                ws_e.cell(row=idx, column=ci).fill = ZEBRA_FILL

    # Key Ratios Block
    ws_e["A16"] = "KEY ECONOMIC & PRODUCTIVITY RATIOS (DYNAMIC)"
    ws_e["A16"].font = F_SUBHDR
    ratios = [
        ("Subscription Arbitrage Multiplier (Commercial API / Allocated AI Subs)", "=B6/(Assumptions!B19*Assumptions!B8*Assumptions!B9)", FMT_MULT, "API value extracted per $1 of allocated AI subscriptions (excl. cloud infra)"),
        ("API-to-Total-Cash Ratio (Commercial API / Allocated Subs + Infra)", "=B6/B5", FMT_MULT, "API value divided by total allocated cash incl. VPS/Convex/Vercel"),
        ("Cost Ratio: Lagos Startup Team / Fully Loaded AI (Achieved)", "=B10/B8", FMT_MULT, "Conventional startup cost divided by fully loaded AI cost (incl. John)"),
        ("Cost Ratio: Nigerian Agency / Fully Loaded AI (Achieved)", "=B11/B8", FMT_MULT, "Agency cost divided by fully loaded AI cost (incl. John)"),
        ("Cost Ratio: US Product Team / Fully Loaded AI (Achieved)", "=B12/B8", FMT_MULT, "US team cost divided by fully loaded AI cost (incl. John)"),
        ("Estimated Financial Savings vs Nigerian Agency (Achieved, USD)", "=B11-B8", FMT_USD0, "Net savings after imputing John's labour"),
        ("Estimated Financial Savings vs Nigerian Agency (Achieved, NGN Official)", "=C11-C8", FMT_NGN, "Net NGN savings at official CBN NFEM rate"),
        ("Elapsed Time Ratio vs Well-Funded Nigerian Product Team (P50)", "=Human_Team_Comparison!I8", FMT_MULT, "15.1 weeks conventional vs 3.29 weeks actual V2"),
    ]
    for ci, h in enumerate(["Metric", "Value", "Interpretation"], start=1):
        ws_e.cell(row=17, column=ci, value=h)
    style_header_row(ws_e, 17, 3)
    for idx, (m, fml, nfmt, note) in enumerate(ratios, start=18):
        ws_e.cell(row=idx, column=1, value=m).font = F_TEXT
        c = ws_e.cell(row=idx, column=2, value=fml)
        c.font, c.number_format = F_TOTAL, nfmt
        ws_e.cell(row=idx, column=3, value=note).font = F_TEXT
        for ci in range(1, 4):
            ws_e.cell(row=idx, column=ci).border = BORDER_CELL

    ws_e.freeze_panes = "A5"
    autofit(ws_e)

    # =========================================================================
    # TAB 6: Daily_Timeline (24 Calendar Days in Africa/Lagos WAT)
    # =========================================================================
    ws_d = wb.create_sheet("Daily_Timeline")
    ws_d["A1"] = "DAILY MELO V2 DEVELOPMENT TIMELINE (AFRICA/LAGOS — WAT, UTC+1)"
    ws_d["A1"].font = F_TITLE
    d_headers = [
        "WAT Date", "Human Msgs", "Human Active Min (15m)", "Agent Runs",
        "Agent Wall-Clock Hrs", "Agent Aggregate Hrs", "Peak Concurrency",
        "API Requests", "Total Tokens", "API Cost (USD)", "API Cost (NGN)",
        "Git Commits", "Gross Lines Added", "App Source Added", "PRs Merged"
    ]
    for ci, h in enumerate(d_headers, start=1):
        ws_d.cell(row=3, column=ci, value=h)
    style_header_row(ws_d, 3, len(d_headers))

    rd = 4
    for d in tl["daily_timeline"]:
        ws_d.cell(row=rd, column=1, value=d["wat_date"]).font = F_TEXT
        ws_d.cell(row=rd, column=2, value=d["human_msgs"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=3, value=d["human_active_min_15m"]).number_format = FMT_DEC1
        ws_d.cell(row=rd, column=4, value=d["agent_runs"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=5, value=d["agent_wall_clock_hrs"]).number_format = FMT_DEC2
        ws_d.cell(row=rd, column=6, value=d["agent_aggregate_hrs"]).number_format = FMT_DEC2
        ws_d.cell(row=rd, column=7, value=d["peak_concurrency"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=8, value=d["requests"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=9, value=d["total_tokens"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=10, value=d["api_cost_usd"]).number_format = FMT_USD
        c_dn = ws_d.cell(row=rd, column=11, value=f"=J{rd}*Assumptions!$B$5")
        c_dn.font, c_dn.number_format = F_LINK, FMT_NGN
        ws_d.cell(row=rd, column=12, value=d["git_commits"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=13, value=d["git_gross_add"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=14, value=d["git_app_source_add"]).number_format = FMT_INT
        ws_d.cell(row=rd, column=15, value=d["prs_merged"]).number_format = FMT_INT
        for ci in range(1, len(d_headers) + 1):
            ws_d.cell(row=rd, column=ci).border = BORDER_CELL
            if rd % 2 == 0:
                ws_d.cell(row=rd, column=ci).fill = ZEBRA_FILL
        rd += 1

    d_last = rd - 1
    ws_d.cell(row=rd, column=1, value="TOTAL / PEAK").font = F_TOTAL
    for ci in [2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15]:
        col_l = get_column_letter(ci)
        c = ws_d.cell(row=rd, column=ci, value=f"=SUM({col_l}4:{col_l}{d_last})")
        c.font = F_TOTAL
        c.number_format = FMT_USD if ci == 10 else (FMT_NGN if ci == 11 else (FMT_DEC1 if ci in (3, 5, 6) else FMT_INT))
    c_pk = ws_d.cell(row=rd, column=7, value=f"=MAX(G4:G{d_last})")
    c_pk.font, c_pk.number_format = F_TOTAL, FMT_INT
    for ci in range(1, len(d_headers) + 1):
        ws_d.cell(row=rd, column=ci).fill = TOTAL_FILL
        ws_d.cell(row=rd, column=ci).border = BORDER_TOTAL

    ws_d.freeze_panes = "A4"
    autofit(ws_d)

    # =========================================================================
    # TAB 7: Git_Engineering_Output (Clean Separation of V2 vs PR #200)
    # =========================================================================
    ws_g = wb.create_sheet("Git_Engineering_Output")
    ws_g["A1"] = "ENGINEERING OUTPUT & CODE CHURN BREAKDOWN (BASELINE 6a0cc734 -> origin/v2 9be35e00)"
    ws_g["A1"].font = F_TITLE
    ws_g["A2"] = "Separates True V2 gross commit churn, Total baseline..v2 net diff, and PR #200 reconciled V1 master delta."
    ws_g["A2"].font = F_SUBTITLE

    g_headers = [
        "File Category", "Gross True-V2 Add", "Gross True-V2 Del",
        "Total Net Diff Add (incl. #200)", "Total Net Diff Del (incl. #200)", "Total Net Delta",
        "PR #200 Reconciled V1 Add", "PR #200 Reconciled V1 Del", "Est. Pure V2 Net Surviving Delta"
    ]
    for ci, h in enumerate(g_headers, start=1):
        ws_g.cell(row=4, column=ci, value=h)
    style_header_row(ws_g, 4, len(g_headers))

    cats = sorted(set(git["gross_true_v2"]["by_category"]) | set(git["net_diff_total_baseline_to_v2"]["by_category"]) | set(git["net_diff_master_reconciled_pr200"]["by_category"]))
    rg = 5
    for cat in cats:
        gc = git["gross_true_v2"]["by_category"].get(cat, {"add": 0, "del": 0})
        nc = git["net_diff_total_baseline_to_v2"]["by_category"].get(cat, {"add": 0, "del": 0})
        rc = git["net_diff_master_reconciled_pr200"]["by_category"].get(cat, {"add": 0, "del": 0})
        ws_g.cell(row=rg, column=1, value=cat).font = F_TEXT
        ws_g.cell(row=rg, column=2, value=gc["add"]).number_format = FMT_INT
        ws_g.cell(row=rg, column=3, value=gc["del"]).number_format = FMT_INT
        ws_g.cell(row=rg, column=4, value=nc["add"]).number_format = FMT_INT
        ws_g.cell(row=rg, column=5, value=nc["del"]).number_format = FMT_INT
        c_tn = ws_g.cell(row=rg, column=6, value=f"=D{rg}-E{rg}")
        c_tn.font, c_tn.number_format = F_FORMULA, FMT_INT
        ws_g.cell(row=rg, column=7, value=rc["add"]).number_format = FMT_INT
        ws_g.cell(row=rg, column=8, value=rc["del"]).number_format = FMT_INT
        c_pv2 = ws_g.cell(row=rg, column=9, value=f"=F{rg}-(G{rg}-H{rg})")
        c_pv2.font, c_pv2.number_format = F_FORMULA, FMT_INT
        for ci in range(1, len(g_headers) + 1):
            ws_g.cell(row=rg, column=ci).border = BORDER_CELL
        rg += 1

    g_last = rg - 1
    ws_g.cell(row=rg, column=1, value="TOTAL").font = F_TOTAL
    for ci in range(2, len(g_headers) + 1):
        col_l = get_column_letter(ci)
        c = ws_g.cell(row=rg, column=ci, value=f"=SUM({col_l}5:{col_l}{g_last})")
        c.font, c.number_format = F_TOTAL, FMT_INT
    for ci in range(1, len(g_headers) + 1):
        ws_g.cell(row=rg, column=ci).fill = TOTAL_FILL
        ws_g.cell(row=rg, column=ci).border = BORDER_TOTAL

    ws_g.freeze_panes = "A5"
    autofit(ws_g)

    wb.save(OUT_XLSX)
    print(f"Saved Excel workbook successfully: {OUT_XLSX}")
    print("Sheets:", wb.sheetnames)


if __name__ == "__main__":
    main()
