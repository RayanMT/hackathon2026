# Step 1: water balance and time left for one tank.
# Tank data (example values) comes from ee_params in seed.json.


def get_usable_volume(params):
    """m^3 of water in the tank now = size * how full it is."""
    return params["capacity_m3"] * params["level_pct"] / 100


def update_volume(volume, flow_in, flow_out):
    """Water one minute later: what was + what entered - what left (m^3 per minute)."""
    return max(0.0, volume + flow_in - flow_out)


def get_minutes_left(volume, flow_in, flow_out):
    """Minutes until the tank is empty, or None if it is not dropping."""
    if flow_out <= flow_in:
        return None
    return volume / (flow_out - flow_in)


if __name__ == "__main__":
    soroka = {"capacity_m3": 500, "level_pct": 85, "demand_m3h": 212}
    volume = get_usable_volume(soroka)
    flow_out = soroka["demand_m3h"] / 60
    for minute in range(121):
        if minute % 30 == 0:
            left = get_minutes_left(volume, 0, flow_out)
            print(f"{minute:3} min after the fault: {volume:5.1f} m^3, {left:.0f} minutes left")
        volume = update_volume(volume, 0, flow_out)
