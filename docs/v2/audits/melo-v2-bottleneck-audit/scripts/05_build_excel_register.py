#!/usr/bin/env python3
"""
Melo V2 Bottleneck Audit — Script 05: Build Formula-Driven Ranked Bottleneck Spreadsheet (.xlsx).
Deliverable #2: artifacts/Melo_V2_Ranked_Bottleneck_Register.xlsx
6 tabs with live Excel formulas & editable assumptions.
"""
import json
import os
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

REPO_ROOT = "/home/dev/workspaces/Melo_School_Management_System"
DATA_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "data", "master_bottleneck_reconciled.json")
OUT_PATH = os.path.join(REPO_ROOT, "melo-v2-bottleneck-audit", "artifacts", "Melo_V2_Ranked_Bottleneck_Register.xlsx")
os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)

# Forest & Cream Executive Palette
DARK_GREEN = "173731"
TEAL_GREEN = "146D59"
LIGHT_MINT = "E6F2EE"
CREAM = "FAF6EB"
LIME = "D5EC7D"
WARN_RED = "FDE8E8"
WARN_AMBER = "FEF3C7"
SOFT_GRAY = "F3F4F6"
INPUT_BLUE = "E0F2FE"

thin = Side(border_style="thin", color="D1D5DB")
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
HDR_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
HDR_FILL = PatternFill("solid", fgColor=DARK_GREEN)
SUB_FILL = PatternFill("solid", fgColor=TEAL_GREEN)
INPUT_FILL = PatternFill("solid", fgColor=INPUT_BLUE)
TOTAL_FILL = PatternFill("solid", fgColor=LIGHT_MINT)
BOLD = Font(name="Calibri", size=10, bold=True)
REG = Font(name="Calibri", size=10)
WRAP = Alignment(wrap_text=True, vertical="top")
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
RIGHT = Alignment(horizontal="right", vertical="center")


def style_header(ws, row, max_col):
    for c in range(1, max_col + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = HDR_FONT
        cell.fill = HDR_FILL
        cell.alignment = CENTER
        cell.border = BORDER
    ws.row_dimensions[row].height = 28


def auto_width(ws, widths):
    for idx, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w


def main():
    D = json.load(open(DATA_PATH))
    ranked = D["ranked_bottlenecks"]
    base = D["baseline"]
    wb = openpyxl.Workbook()

    # =========================================================================
    # TAB 1: Assumptions & Savings Waterfall (editable controls + 3 ledgers)
    # =========================================================================
    ws_assump = wb.active
    ws_assump.title = "1_Assumptions_and_Savings"
    ws_assump.views.sheetView[0].showGridLines = True

    ws_assump["A1"] = "MELO V2 — DEVELOPMENT BOTTLENECK & EFFICIENCY FINANCIAL MODEL (EDITABLE)"
    ws_assump["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)
    ws_assump["A2"] = "Blue cells are editable assumptions. All savings below are strictly non-double-counted (disjoint pools + interaction dampening) across 3 separate ledgers."
    ws_assump["A2"].font = Font(name="Calibri", size=10, italic=True, color="4B5563")

    assumptions = [
        ("Editable Assumptions", "Value", "Units / Source"),
        ("Founder Hourly Rate (Base)", 50.0, "USD / hour (edit to 100 or 150 to model senior opportunity cost)"),
        ("FX Rate — Official CBN NFEM", 1399.0, "NGN / USD (2026-12-21 CBN NFEM)"),
        ("FX Rate — Lagos Parallel", 1525.0, "NGN / USD (2026-12-21 Lagos parallel)"),
        ("Baseline Human Total Inferred Hours", base["human_total_inferred_hrs"], "Hours (42.29h active chat + 24.51h kickoff/Doop/pilot)"),
        ("Baseline Aggregate Agent Runtime", base["aggregate_agent_hrs"], "Agent-hours across 1,453 V2 core runs (124.27h wall-clock union)"),
        ("Baseline V2 Core Tokens", base["tokens_m"], "Million tokens (5,977.29M across 30,752 API requests)"),
        ("Baseline API-Equivalent Spend", base["api_cost_usd"], "USD (23.03-day sprint; 10.23x subscription arbitrage vs $173.81 subs)"),
        ("Baseline Allocated Cash Spend", base["allocated_cash_usd"], "USD (23.03/30d prorated @ 66.6% Melo workstation share)"),
        ("VPS RAM Upgrade Monthly Cost (32-64 GiB)", 35.0, "USD / month incremental hardware cost"),
        ("Overflow Seat Consolidation Savings", 55.0, "USD / month (retiring redundant overflow seats once quota stops end)"),
        ("Target Sustained Concurrency (V2.5)", 3.5, "x concurrent active agents (vs 1.509x V2 baseline)"),
    ]
    for r_i, (k, v, u) in enumerate(assumptions, start=4):
        ws_assump.cell(r_i, 1, k).font = BOLD if r_i == 4 else REG
        c_val = ws_assump.cell(r_i, 2, v)
        ws_assump.cell(r_i, 3, u).font = REG
        if r_i == 4:
            style_header(ws_assump, 4, 3)
        else:
            c_val.fill = INPUT_FILL
            c_val.font = BOLD
            c_val.alignment = RIGHT
            c_val.border = BORDER
            ws_assump.cell(r_i, 1).border = BORDER
            ws_assump.cell(r_i, 3).border = BORDER
            if isinstance(v, float) and v >= 100:
                c_val.number_format = "#,##0.00"
            elif isinstance(v, float):
                c_val.number_format = "0.00"

    # Non-double-counted 3-Ledger Summary linked via formulas to Tab 2 (Ranked Register)!
    ws_assump["A18"] = "THREE SEPARATE ECONOMIC LEDGERS (BASE TARGET — LIVE LINKED TO RANKED REGISTER)"
    ws_assump["A18"].font = Font(name="Calibri", size=12, bold=True, color=DARK_GREEN)
    hdrs = ["Ledger / Metric", "V2 Baseline", "Base Savings (23-Day Sprint)", "% Reduction", "CBN Official (NGN)", "Lagos Parallel (NGN)", "30-Day Monthly Equiv (USD)"]
    for ci, h in enumerate(hdrs, start=1):
        ws_assump.cell(19, ci, h)
    style_header(ws_assump, 19, 7)

    # Row 20: Human Time (hrs)
    ledger_rows = [
        ("Ledger 1a: Founder Total Time Saved (hrs)", "=B8", "=SUM('2_Ranked_Register'!P5:P22)/60", "=C20/B20", "", "", "=C20*(30/23.03)"),
        ("Ledger 1b: Founder Opportunity Value (USD @ B5)", "=B8*B5", "=C20*B5", "=C21/B21", "=C21*B6", "=C21*B7", "=C21*(30/23.03)"),
        ("Ledger 2a: Aggregate Agent Runtime Saved (hrs)", "=B9", "=SUM('2_Ranked_Register'!Q5:Q22)", "=C22/B22", "", "", "=C22*(30/23.03)"),
        ("Ledger 2b: Token Volume Saved (M tokens)", "=B10", "=SUM('2_Ranked_Register'!R5:R22)", "=C23/B23", "", "", "=C23*(30/23.03)"),
        ("Ledger 2c: API-Equivalent Compute Capacity Unlocked (USD)", "=B11", "=SUM('2_Ranked_Register'!S5:S22)", "=C24/B24", "=C24*B6", "=C24*B7", "=C24*(30/23.03)"),
        ("Ledger 3: Direct Cash P&L Impact (Subs Saved - VPS Upgrade)", "=B12", "=(B14-B13)*(23.03/30)", "=C25/B25", "=C25*B6", "=C25*B7", "=B14-B13"),
        ("Wall-Clock Delivery Time Compression (hrs @ Target Concurrency)", 124.27, "=124.27-((B9-C22)/B15)", "=C26/B26", "", "", ""),
    ]
    for offset, row_vals in enumerate(ledger_rows):
        r = 20 + offset
        for ci, val in enumerate(row_vals, start=1):
            cell = ws_assump.cell(r, ci, val)
            cell.border = BORDER
            cell.font = BOLD if ci in (1, 3) else REG
            if ci > 1 and val != "":
                cell.alignment = RIGHT
                if ci == 4:
                    cell.number_format = "0.0%"
                elif ci in (5, 6):
                    cell.number_format = '"₦"#,##0'
                elif "USD" in row_vals[0] or "Cash" in row_vals[0]:
                    cell.number_format = '"$"#,##0.00'
                else:
                    cell.number_format = "#,##0.00"
        if r in (21, 24, 25):
            for ci in range(1, 8):
                ws_assump.cell(r, ci).fill = TOTAL_FILL

    auto_width(ws_assump, [48, 16, 26, 14, 18, 18, 24])

    # =========================================================================
    # TAB 2: Ranked Bottleneck Register (all 18 items, live formulas)
    # =========================================================================
    ws_reg = wb.create_sheet("2_Ranked_Register")
    ws_reg.freeze_panes = "E5"
    ws_reg["A1"] = "MELO V2 — MASTER RANKED BOTTLENECK REGISTER (18 DEDUPLICATED BOTTLENECKS)"
    ws_reg["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)
    ws_reg["A2"] = "Ranked by Composite Friction Score (30% API USD, 25% Human Time, 25% Agent Runtime, 10% Wall-Clock Wait, 10% Severity). Marginal columns are interaction-dampened so SUM = non-double-counted Base Target."
    ws_reg["A2"].font = Font(name="Calibri", size=10, italic=True, color="4B5563")

    reg_headers = [
        "Rank", "ID", "Severity", "Category", "Horizon", "Bottleneck",
        "Friction Score", "Share %", "Cum Friction %", "Frequency",
        "Standalone Human (m)", "Standalone Agent (h)", "Standalone Wait (h)", "Standalone Tokens (M)", "Standalone API ($)",
        "Marginal Human Saved (m)", "Marginal Agent Saved (h)", "Marginal Tokens Saved (M)", "Marginal API Saved ($)",
        "Marginal API Saved (CBN ₦)", "Marginal Founder Value ($)", "Combined Value (API + Founder $)",
        "Effort", "Confidence", "Root Cause", "Supporting Evidence", "Recommended Solution", "Expected Savings", "Associated Risks",
    ]
    for ci, h in enumerate(reg_headers, start=1):
        ws_reg.cell(4, ci, h)
    style_header(ws_reg, 4, len(reg_headers))

    for i, b in enumerate(ranked):
        r = 5 + i
        vals = [
            b["rank"], b["id"], b["severity"], b["category"], b["horizon"], b["bottleneck"],
            b["friction_score"], f"=G{r}/$G$23", f"=SUM($G$5:G{r})/$G$23", b["frequency"],
            b["human_min_standalone"], b["agent_hrs_standalone"], b["wall_wait_hrs_standalone"], b["tokens_m_standalone"], b["api_usd_standalone"],
            b["marginal_human_min"], b["marginal_agent_hrs"], b["marginal_tokens_m"], b["marginal_api_usd"],
            f"=S{r}*'1_Assumptions_and_Savings'!$B$6",
            f"=(P{r}/60)*'1_Assumptions_and_Savings'!$B$5",
            f"=S{r}+U{r}",
            b["effort"], b["confidence"], b["root_cause"], b["supporting_evidence"],
            b["recommended_solution"], b["expected_savings_summary"], b["risks"],
        ]
        for ci, v in enumerate(vals, start=1):
            c = ws_reg.cell(r, ci, v)
            c.border = BORDER
            c.font = BOLD if ci in (1, 2, 7) else REG
            c.alignment = CENTER if ci in (1, 2, 3, 5, 24) else (RIGHT if 7 <= ci <= 9 or 11 <= ci <= 22 else WRAP)
            if ci in (8, 9):
                c.number_format = "0.0%"
            elif ci in (15, 19, 21, 22):
                c.number_format = '"$"#,##0.00'
            elif ci == 20:
                c.number_format = '"₦"#,##0'
            elif ci in (7, 11, 14, 16, 18):
                c.number_format = "#,##0.0"
            elif ci in (12, 13, 17):
                c.number_format = "#,##0.00"
        # Severity tint
        if "P0" in b["severity"]:
            ws_reg.cell(r, 3).fill = PatternFill("solid", fgColor=WARN_RED)
        elif "P1" in b["severity"]:
            ws_reg.cell(r, 3).fill = PatternFill("solid", fgColor=WARN_AMBER)
        ws_reg.row_dimensions[r].height = 48

    # Totals Row 23
    ws_reg.cell(23, 1, "TOTAL").font = BOLD
    ws_reg.cell(23, 6, "Reconciled Non-Double-Counted Totals (18 Bottlenecks)").font = BOLD
    ws_reg.cell(23, 7, "=SUM(G5:G22)").number_format = "#,##0.0"
    ws_reg.cell(23, 8, "=SUM(H5:H22)").number_format = "0.0%"
    ws_reg.cell(23, 9, 1.0).number_format = "0.0%"
    for col_idx, fmt in [(16, "#,##0.0"), (17, "#,##0.00"), (18, "#,##0.0"), (19, '"$"#,##0.00'), (20, '"₦"#,##0'), (21, '"$"#,##0.00'), (22, '"$"#,##0.00')]:
        col_let = get_column_letter(col_idx)
        c = ws_reg.cell(23, col_idx, f"=SUM({col_let}5:{col_let}22)")
        c.number_format = fmt
    for ci in range(1, len(reg_headers) + 1):
        c = ws_reg.cell(23, ci)
        c.fill = TOTAL_FILL
        c.font = BOLD
        c.border = BORDER

    auto_width(ws_reg, [6, 8, 13, 20, 16, 40, 12, 9, 12, 26, 14, 14, 14, 14, 14, 15, 15, 15, 15, 16, 16, 18, 20, 18, 42, 44, 44, 38, 34])

    # =========================================================================
    # TAB 3: Pareto Analysis (By Rank Tier, Category, and Implementation Horizon)
    # =========================================================================
    ws_par = wb.create_sheet("3_Pareto_Analysis")
    ws_par["A1"] = "PARETO 80/20 ANALYSIS — WHERE TO FOCUS FIRST"
    ws_par["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)

    # Category Rollup using SUMIF formulas
    ws_par["A3"] = "A. Friction & Non-Double-Counted Savings by Category"
    ws_par["A3"].font = BOLD
    cat_hdrs = ["Category", "Count", "Friction Score", "Share %", "Human Saved (hrs)", "Agent Saved (hrs)", "Tokens Saved (M)", "API Saved ($)", "Combined Value ($)"]
    for ci, h in enumerate(cat_hdrs, start=1):
        ws_par.cell(4, ci, h)
    style_header(ws_par, 4, len(cat_hdrs))

    cats = D["friction_heatmap"]["categories"]
    for idx, cat in enumerate(cats):
        r = 5 + idx
        ws_par.cell(r, 1, cat)
        ws_par.cell(r, 2, f"=COUNTIF('2_Ranked_Register'!$D$5:$D$22, A{r})")
        ws_par.cell(r, 3, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$G$5:$G$22)")
        ws_par.cell(r, 4, f"=C{r}/$C$11")
        ws_par.cell(r, 5, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$P$5:$P$22)/60")
        ws_par.cell(r, 6, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$Q$5:$Q$22)")
        ws_par.cell(r, 7, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$R$5:$R$22)")
        ws_par.cell(r, 8, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$S$5:$S$22)")
        ws_par.cell(r, 9, f"=SUMIF('2_Ranked_Register'!$D$5:$D$22, A{r}, '2_Ranked_Register'!$V$5:$V$22)")
        for ci in range(1, 10):
            c = ws_par.cell(r, ci)
            c.border = BORDER
            c.font = REG
            if ci >= 2:
                c.alignment = RIGHT
        ws_par.cell(r, 3).number_format = "#,##0.0"
        ws_par.cell(r, 4).number_format = "0.0%"
        ws_par.cell(r, 5).number_format = "0.00"
        ws_par.cell(r, 6).number_format = "0.00"
        ws_par.cell(r, 7).number_format = "#,##0.0"
        ws_par.cell(r, 8).number_format = '"$"#,##0.00'
        ws_par.cell(r, 9).number_format = '"$"#,##0.00'

    ws_par.cell(11, 1, "TOTAL")
    for ci in range(2, 10):
        col_let = get_column_letter(ci)
        ws_par.cell(11, ci, f"=SUM({col_let}5:{col_let}10)")
    for ci in range(1, 10):
        c = ws_par.cell(11, ci)
        c.fill = TOTAL_FILL
        c.font = BOLD
        c.border = BORDER
    ws_par.cell(11, 4).number_format = "0.0%"
    ws_par.cell(11, 8).number_format = '"$"#,##0.00'
    ws_par.cell(11, 9).number_format = '"$"#,##0.00'

    # Horizon Rollup
    ws_par["A14"] = "B. Savings Unlock by Implementation Horizon"
    ws_par["A14"].font = BOLD
    for ci, h in enumerate(["Horizon", "Count", "Friction Score", "Share %", "Human Saved (hrs)", "Agent Saved (hrs)", "Tokens Saved (M)", "API Saved ($)", "Combined Value ($)"], start=1):
        ws_par.cell(15, ci, h)
    style_header(ws_par, 15, 9)
    horizons = ["Day 1", "Day 1 + Week 1", "Week 1", "Week 1 + Weeks 2-4", "Weeks 2-4"]
    for idx, hz in enumerate(horizons):
        r = 16 + idx
        ws_par.cell(r, 1, hz)
        ws_par.cell(r, 2, f"=COUNTIF('2_Ranked_Register'!$E$5:$E$22, A{r})")
        ws_par.cell(r, 3, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$G$5:$G$22)")
        ws_par.cell(r, 4, f"=C{r}/$C$21")
        ws_par.cell(r, 5, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$P$5:$P$22)/60")
        ws_par.cell(r, 6, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$Q$5:$Q$22)")
        ws_par.cell(r, 7, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$R$5:$R$22)")
        ws_par.cell(r, 8, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$S$5:$S$22)")
        ws_par.cell(r, 9, f"=SUMIF('2_Ranked_Register'!$E$5:$E$22, A{r}, '2_Ranked_Register'!$V$5:$V$22)")
        for ci in range(1, 10):
            c = ws_par.cell(r, ci)
            c.border = BORDER
            c.font = REG
            if ci >= 2:
                c.alignment = RIGHT
        ws_par.cell(r, 4).number_format = "0.0%"
        ws_par.cell(r, 8).number_format = '"$"#,##0.00'
        ws_par.cell(r, 9).number_format = '"$"#,##0.00'
    ws_par.cell(21, 1, "TOTAL")
    for ci in range(2, 10):
        col_let = get_column_letter(ci)
        ws_par.cell(21, ci, f"=SUM({col_let}16:{col_let}20)")
    for ci in range(1, 10):
        c = ws_par.cell(21, ci)
        c.fill = TOTAL_FILL
        c.font = BOLD
        c.border = BORDER
    ws_par.cell(21, 4).number_format = "0.0%"
    ws_par.cell(21, 8).number_format = '"$"#,##0.00'
    ws_par.cell(21, 9).number_format = '"$"#,##0.00'
    auto_width(ws_par, [24, 10, 15, 11, 18, 18, 18, 15, 18])

    # =========================================================================
    # TAB 4: Model Routing Economics (10 Task Categories)
    # =========================================================================
    ws_mod = wb.create_sheet("4_Model_Routing_Economics")
    ws_mod["A1"] = "RECONCILED 10-TASK-CATEGORY MODEL ECONOMICS & ROUTING SAVINGS (98.95% SESSION COVERAGE)"
    ws_mod["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)
    m_hdrs = ["Task Category", "Threads", "Runs", "Fail %", "Agent Hrs", "Tokens (M)", "Current API ($)", "Recommended Primary", "Tier-0 Share %", "Routed Only ($)", "Routed + Hygiene ($)", "Total Saved ($)", "Saved %"]
    for ci, h in enumerate(m_hdrs, start=1):
        ws_mod.cell(3, ci, h)
    style_header(ws_mod, 3, len(m_hdrs))

    for idx, m in enumerate(D["model_task_reconciled"]):
        r = 4 + idx
        vals = [
            m["category"], m["threads"], m["runs"], m["fail_pct"] / 100.0, m["agent_hrs"],
            m["tokens_m"], m["api_usd"], m["primary"], m["tier0_share_pct"] / 100.0,
            m["routed_usd"], m["routed_hygiene_usd"], f"=G{r}-K{r}", f"=L{r}/G{r}"
        ]
        for ci, v in enumerate(vals, start=1):
            c = ws_mod.cell(r, ci, v)
            c.border = BORDER
            c.font = REG
            if ci in (4, 9, 13):
                c.number_format = "0.0%"
            elif ci in (7, 10, 11, 12):
                c.number_format = '"$"#,##0.00'
            elif ci in (5, 6):
                c.number_format = "#,##0.00"
    r_tot = 4 + len(D["model_task_reconciled"])
    ws_mod.cell(r_tot, 1, "TOTAL V2 CORE")
    for ci in (2, 3, 5, 6, 7, 10, 11, 12):
        col_let = get_column_letter(ci)
        ws_mod.cell(r_tot, ci, f"=SUM({col_let}4:{col_let}{r_tot-1})")
    ws_mod.cell(r_tot, 13, f"=L{r_tot}/G{r_tot}")
    for ci in range(1, 14):
        c = ws_mod.cell(r_tot, ci)
        c.fill = TOTAL_FILL
        c.font = BOLD
        c.border = BORDER
    for ci in (7, 10, 11, 12):
        ws_mod.cell(r_tot, ci).number_format = '"$"#,##0.00'
    ws_mod.cell(r_tot, 13).number_format = "0.0%"
    auto_width(ws_mod, [28, 10, 10, 10, 12, 13, 15, 30, 14, 15, 18, 15, 11])

    # =========================================================================
    # TAB 5: Friction Heatmap Matrix (6 Categories x 8 Lifecycle Stages)
    # =========================================================================
    ws_hm = wb.create_sheet("5_Friction_Heatmap")
    ws_hm["A1"] = "DEVELOPMENT FRICTION HEATMAP (0 = LOW FRICTION, 100 = CRITICAL BOTTLENECK)"
    ws_hm["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)
    stages = D["friction_heatmap"]["stages"]
    ws_hm.cell(3, 1, "Category \\ Lifecycle Stage")
    for ci, st in enumerate(stages, start=2):
        ws_hm.cell(3, ci, st)
    ws_hm.cell(3, len(stages) + 2, "Row Avg")
    style_header(ws_hm, 3, len(stages) + 2)

    for ri, cat in enumerate(cats):
        r = 4 + ri
        ws_hm.cell(r, 1, cat).font = BOLD
        ws_hm.cell(r, 1).border = BORDER
        row_scores = D["friction_heatmap"]["matrix"][cat]
        for ci, sc in enumerate(row_scores, start=2):
            c = ws_hm.cell(r, ci, sc)
            c.alignment = CENTER
            c.font = BOLD if sc >= 75 else REG
            c.border = BORDER
            if sc >= 85:
                c.fill = PatternFill("solid", fgColor="FCA5A5")
            elif sc >= 70:
                c.fill = PatternFill("solid", fgColor="FDBA74")
            elif sc >= 50:
                c.fill = PatternFill("solid", fgColor="FDE68A")
            elif sc >= 30:
                c.fill = PatternFill("solid", fgColor="D9F99D")
            else:
                c.fill = PatternFill("solid", fgColor="E5E7EB")
        avg_c = ws_hm.cell(r, len(stages) + 2, f"=AVERAGE(B{r}:I{r})")
        avg_c.number_format = "0.0"
        avg_c.font = BOLD
        avg_c.alignment = CENTER
        avg_c.border = BORDER
        avg_c.fill = TOTAL_FILL

    r_avg = 4 + len(cats)
    ws_hm.cell(r_avg, 1, "Stage Avg Friction").font = BOLD
    ws_hm.cell(r_avg, 1).fill = TOTAL_FILL
    ws_hm.cell(r_avg, 1).border = BORDER
    for ci in range(2, len(stages) + 3):
        col_let = get_column_letter(ci)
        c = ws_hm.cell(r_avg, ci, f"=AVERAGE({col_let}4:{col_let}{r_avg-1})")
        c.number_format = "0.0"
        c.font = BOLD
        c.alignment = CENTER
        c.fill = TOTAL_FILL
        c.border = BORDER
    auto_width(ws_hm, [24] + [18] * len(stages) + [12])

    # =========================================================================
    # TAB 6: Measurable Baseline KPI Scorecard (18 KPIs)
    # =========================================================================
    ws_kpi = wb.create_sheet("6_Baseline_KPI_Scorecard")
    ws_kpi["A1"] = "MELO V2 — MEASURABLE OPERATIONAL BASELINE (DEC 21, 2026) & 30-DAY TARGETS"
    ws_kpi["A1"].font = Font(name="Calibri", size=14, bold=True, color=DARK_GREEN)
    k_hdrs = ["KPI ID", "Metric", "Dec 21, 2026 Baseline (Measured)", "30-Day V2.5 Target", "Authoritative Data Source", "Owner"]
    for ci, h in enumerate(k_hdrs, start=1):
        ws_kpi.cell(3, ci, h)
    style_header(ws_kpi, 3, len(k_hdrs))
    for idx, k in enumerate(D["baseline_kpis"]):
        r = 4 + idx
        for ci, val in enumerate([k["id"], k["metric"], k["baseline"], k["target_30d"], k["source"], k["owner"]], start=1):
            c = ws_kpi.cell(r, ci, val)
            c.border = BORDER
            c.font = BOLD if ci in (1, 2) else REG
            c.alignment = CENTER if ci in (1, 6) else WRAP
        ws_kpi.row_dimensions[r].height = 24
    auto_width(ws_kpi, [10, 36, 40, 36, 36, 16])

    wb.save(OUT_PATH)
    print(f"Saved Excel workbook: {OUT_PATH} ({os.path.getsize(OUT_PATH):,} bytes)")


if __name__ == "__main__":
    main()
