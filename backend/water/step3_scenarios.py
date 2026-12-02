# Step 3: read a scenario file and create the data of one site, minute by minute
import json
import random
from pathlib import Path

from water.step1_water_balance import get_usable_volume, update_volume
from water.step2_diagnosis import expected_current

FOLDER = Path(__file__).parent / "scenarios"
SENSOR_NOISE = 0.003    # normal jumping of the level sensor, part of the tank size


def load_scenario(name):
    return json.loads((FOLDER / f"{name}.json").read_text(encoding="utf-8"))


def list_scenarios():
    return [{"name": f.stem, "title": load_scenario(f.stem)["title"]}
            for f in sorted(FOLDER.glob("*.json"))]


def create_data(scenario, params, last_minute=140, seed=1):
    """params = ee_params of the site. Normal day: the pump replaces what people use."""
    noise = random.Random(seed)    # same seed = same demo every time
    normal = {"command": "ON", "voltage": 400, "current": expected_current(params["power_kw"]),
              "flow_m3h": params["demand_m3h"], "sensor_frozen": False}
    start = volume = get_usable_volume(params)
    rows = []
    for minute in range(last_minute + 1):
        state = dict(normal)
        if minute >= scenario["fault_minute"]:
            state.update(scenario["changes"])

        # a frozen sensor keeps showing the starting level
        shown = start if state["sensor_frozen"] else volume
        rows.append({
            "minute": minute,
            "command": state["command"],
            "voltage": state["voltage"],
            "current": state["current"],
            "flow_m3h": state["flow_m3h"],
            "demand_m3h": params["demand_m3h"],
            "sensor_volume": shown + noise.gauss(0, SENSOR_NOISE * params["capacity_m3"]),
        })
        volume = update_volume(volume, state["flow_m3h"] / 60, params["demand_m3h"] / 60)
    return rows
