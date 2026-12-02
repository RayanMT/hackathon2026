# Step 5: does the level sensor agree with the water balance?
# Assumes the flow meters and the starting volume are correct.
from water.step1_water_balance import get_usable_volume, update_volume

THRESHOLD = 0.015    # part of the tank size, five times the normal sensor noise


def check_sensor(rows, params):
    """Minute of the first disagreement, or None."""
    volume = get_usable_volume(params)
    for row in rows:
        if abs(row["sensor_volume"] - volume) > THRESHOLD * params["capacity_m3"]:
            return row["minute"]
        volume = update_volume(volume, row["flow_m3h"] / 60, row["demand_m3h"] / 60)
    return None
