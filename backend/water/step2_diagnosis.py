# Step 2: why did the water flow stop? (command, voltage, current, flow)

MIN_VOLTAGE = 50.0    # V, below this we say "no voltage"
MIN_CURRENT = 2.0     # A, below this we say "no current"
MIN_FLOW = 5.0        # m^3 per hour, below this we say "no flow"

VOLTAGE_RANGE = (360, 440)    # V, line to line (400 V, three-phase)
CURRENT_TOLERANCE = 0.15      # normal current is +-15% of the expected current
POWER_FACTOR = 0.85


def expected_current(power_kw, voltage=400):
    """Three-phase motor: power = 1.73 * voltage * current * power factor."""
    return power_kw * 1000 / (1.73 * voltage * POWER_FACTOR)


def get_power_warning(command, voltage, current, power_kw):
    """Early warning: the pump has power, but the numbers are not normal."""
    if command != "ON" or voltage <= MIN_VOLTAGE or current <= MIN_CURRENT:
        return None    # stopped or no power: diagnose() handles it
    if not VOLTAGE_RANGE[0] <= voltage <= VOLTAGE_RANGE[1]:
        return "abnormal_voltage"
    normal = expected_current(power_kw)
    if abs(current - normal) > CURRENT_TOLERANCE * normal:
        return "abnormal_current"
    return None


def diagnose(command, voltage, current, flow_m3h):
    has_voltage = voltage > MIN_VOLTAGE
    has_current = current > MIN_CURRENT
    has_flow = flow_m3h > MIN_FLOW

    if command == "ON" and has_voltage and has_current and has_flow:
        return "normal"
    if command == "ON" and not has_voltage and not has_current and not has_flow:
        return "power_outage"
    if command == "OFF" and has_voltage and not has_current and not has_flow:
        return "stopped_by_command"
    if command == "ON" and has_voltage and not has_current and not has_flow:
        return "motor_fault"
    if command == "ON" and has_voltage and has_current and not has_flow:
        return "mechanical_fault"
    return "unknown"


if __name__ == "__main__":
    print(f"125 kW pump, normal current: {expected_current(125):.0f} A")
    print("all good:          ", diagnose("ON", 400, 213, 480))
    print("no voltage:        ", diagnose("ON", 0, 0, 0))
    print("command is OFF:    ", diagnose("OFF", 400, 0, 0))
    print("no current:        ", diagnose("ON", 400, 0, 0))
    print("current, no flow:  ", diagnose("ON", 400, 213, 0))
    print("impossible mix:    ", diagnose("OFF", 400, 213, 480))
    print("warning, 61 A:     ", get_power_warning("ON", 400, 61, 125))
    print("warning, all good: ", get_power_warning("ON", 400, 213, 125))
