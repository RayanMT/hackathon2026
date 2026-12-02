# Link to the Data Feed: diagnose every pump from its measurements
from water.step2_diagnosis import diagnose, get_power_warning

NEEDED = ("command", "voltage_v", "motor_amp", "flow_m3h")


def check_feed(graph, lines):
    """Every change of diagnosis: [{minute, asset, label, result}]. Line number = minute."""
    nodes = {n["id"]: n for n in graph["nodes"]}
    last, changes = {}, []
    for line in lines:
        asset, data = line.get("asset"), line.get("telemetry") or {}
        if asset not in nodes or any(k not in data for k in NEEDED):
            continue
        try:
            voltage, current, flow = (float(data[k]) for k in NEEDED[1:])
        except (TypeError, ValueError):
            continue    # a broken line is not a measurement
        result = diagnose(data["command"], voltage, current, flow)
        power = nodes[asset]["ee_params"].get("power_kw")
        if result == "normal" and power:
            result = get_power_warning(data["command"], voltage, current, power) or "normal"
        if result != last.get(asset, "normal"):
            changes.append({"minute": line["line_no"], "asset": asset,
                            "label": nodes[asset]["label"], "result": result})
        last[asset] = result
    return changes
