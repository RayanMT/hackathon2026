# Step 6: one report (dict / JSON) for the Water page
from water.step2_diagnosis import diagnose, get_power_warning
from water.step3_scenarios import load_scenario, create_data
from water.step4_decisions import make_plan
from water.step5_sensor_check import check_sensor


def empty_report(title):
    return {"title": title, "sites": [], "resources": None, "soroka_risk": None, "notes": [], "actions": [], "restored": [],
            "presses": []}


def build_report(graph, name):
    """Report for a prepared scenario file. The fault is found from the data."""
    scenario = load_scenario(name)
    site = scenario["site"]
    params = next(n for n in graph["nodes"] if n["id"] == site)["ee_params"]
    rows = create_data(scenario, params)

    report = empty_report(scenario["title"])
    stops = {}
    for row in rows:
        cause = diagnose(row["command"], row["voltage"], row["current"], row["flow_m3h"])
        if cause != "normal":
            stops[site] = (row["minute"], cause, row["minute"])
            break
        warning = get_power_warning(row["command"], row["voltage"], row["current"], params["power_kw"])
        if warning and not report["notes"]:
            report["notes"].append(f"{warning.replace('_', ' ')} at T+{row['minute']}")
    report.update(make_plan(graph, stops))

    suspicious = check_sensor(rows, params)
    if suspicious is not None:
        report["notes"].append(f"Level sensor does not match the water balance (T+{suspicious}). "
                               "Send a person to read the level on site")
    return report
