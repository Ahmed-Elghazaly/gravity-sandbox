"""Runs reference integrations with REBOUND's IAS15 and writes tests/fixtures/rebound.json.

REBOUND (Rein & Liu 2012; IAS15: Rein & Spiegel 2015; step criterion: Pham,
Rein & Spiegel 2024) is the standard N-body code in planetary dynamics. The
app's IAS15 is an independent implementation of the same method, so it should
choose the same step sizes and land on the same states. Units: G = 1.

Usage:
    pip install rebound==5.2.5
    python3 -I scripts/rebound-fixtures.py
"""

import json
import math
from pathlib import Path

import rebound

assert rebound.__version__ == "5.2.5", rebound.__version__
out = {"rebound": rebound.__version__, "problems": []}


def state(sim):
    return [[p.x, p.y, p.z, p.vx, p.vy, p.vz] for p in sim.particles]


def setup(bodies, dt):
    sim = rebound.Simulation()
    sim.integrator = "ias15"
    sim.dt = dt
    for b in bodies:
        sim.add(m=b["m"], x=b["x"][0], y=b["x"][1], z=b["x"][2], vx=b["v"][0], vy=b["v"][1], vz=b["v"][2])
    return sim


def problem(name, bodies, dt, times, first_steps=12):
    sim = setup(bodies, dt)
    dts = []
    for _ in range(first_steps):
        sim.steps(1)
        dts.append(sim.dt_last_done)
    sim = setup(bodies, dt)
    samples = []
    for t in times:
        sim.integrate(t, exact_finish_time=1)
        samples.append({"t": t, "state": state(sim), "steps": sim.steps_done})
    out["problems"].append({"name": name, "bodies": bodies, "dt": dt, "firstSteps": dts, "samples": samples})


e = 0.5
problem("kepler-e0.5", [
    {"m": 1, "x": [0, 0, 0], "v": [0, 0, 0]},
    {"m": 0, "x": [1 - e, 0, 0], "v": [0, math.sqrt((1 + e) / (1 - e)), 0]},
], 0.01, [2 * math.pi * 100])

x1 = (0.97000436, -0.24308753)
v3 = (-0.93240737, -0.86473146)
problem("figure-eight", [
    {"m": 1, "x": [x1[0], x1[1], 0], "v": [-v3[0] / 2, -v3[1] / 2, 0]},
    {"m": 1, "x": [-x1[0], -x1[1], 0], "v": [-v3[0] / 2, -v3[1] / 2, 0]},
    {"m": 1, "x": [0, 0, 0], "v": [v3[0], v3[1], 0]},
], 0.01, [6.32591398, 10 * 6.32591398])

problem("pythagorean", [
    {"m": 3, "x": [1, 3, 0], "v": [0, 0, 0]},
    {"m": 4, "x": [-2, -1, 0], "v": [0, 0, 0]},
    {"m": 5, "x": [1, -1, 0], "v": [0, 0, 0]},
], 0.01, [5, 10, 15])

# A star with two inclined, eccentric planets and a moon-like close companion.
problem("hierarchical", [
    {"m": 1, "x": [0, 0, 0], "v": [0, 0, 0]},
    {"m": 1e-3, "x": [1, 0, 0.05], "v": [0, 1.05, 0.1]},
    {"m": 1e-5, "x": [1.01, 0, 0.05], "v": [0, 1.05 + 0.3, 0.1]},
    {"m": 3e-4, "x": [-2.5, 0.3, 0], "v": [0.05, -0.62, 0.02]},
], 0.01, [5, 20])

# A fast hyperbolic close encounter between equal masses.
problem("flyby", [
    {"m": 1, "x": [-10, 0.01, 0], "v": [1, 0, 0]},
    {"m": 1, "x": [10, -0.01, 0], "v": [-1, 0, 0]},
], 0.01, [10, 20])

path = Path(__file__).resolve().parent.parent / "tests/fixtures/rebound.json"
path.write_text(json.dumps(out, indent=1) + "\n")
print("wrote", path)
