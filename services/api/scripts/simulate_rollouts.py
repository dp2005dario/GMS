"""Simula miles de lanzamientos para medir el controlador de despliegues.

    cd services/api && python scripts/simulate_rollouts.py

Mide, según el número de jugadores, cuántas veces se revierte por error una versión BUENA
(falso positivo) y cuánto tarda en detectarse una MALA. Los jugadores siguen el mismo modelo que
los simulados de la demo (FPS, errores). Ver docs/adr/0009.
"""

import random
import sys

sys.path.insert(0, ".")
from app.deploys import Health, evaluate


def run(bad, players, rng, min_sessions, p_err_good=0.004, stages=(5, 25, 50, 100), bake=90):
    """Devuelve ('rollback', segundos) o ('completed', segundos)."""
    t = 0
    for pct in stages:
        n_c = sum(rng.random() < pct / 100 for _ in range(players))
        n_b = players - n_c
        acc = {"c": [0, 0, 0.0, 0.0], "b": [0, 0, 0.0, 0.0]}  # errores, muestras, suma, sumsq
        stage_t = 0
        while True:
            stage_t += 10
            t += 10
            for key, n, is_bad in (("c", n_c, bad), ("b", n_b, False)):
                for _ in range(n):
                    slow = rng.random() < (0.45 if is_bad else 0.07)
                    fps = rng.uniform(24, 45) if slow else rng.uniform(56, 60)
                    a = acc[key]
                    a[1] += 1
                    a[2] += fps
                    a[3] += fps * fps
                    if rng.random() < (0.22 if is_bad else p_err_good):
                        a[0] += 1
            if True:  # el controlador comprueba en cada ronda
                hs = {}
                for key, n in (("c", n_c), ("b", n_b)):
                    e, k, s, sq = acc[key]
                    mean = s / k if k else None
                    var = max(0, sq / k - mean**2) * k / max(1, k - 1) if k else 0
                    hs[key] = Health(key, sessions=n, errors=e, fps=mean, fps_samples=k, fps_var=var)
                verdict, _ = evaluate(hs["c"], hs["b"], {"min_sessions": min_sessions})
                if verdict == "unhealthy":
                    return "rollback", t
                if verdict == "healthy" and stage_t >= bake:
                    break
            if stage_t > 1800:
                return "stuck", t
    return "completed", t


rng = random.Random(7)
for players in (90, 150, 210):
    goods = [run(False, players, rng, 10, stages=(10, 50, 100)) for _ in range(400)]
    bads = [run(True, players, rng, 10, stages=(10, 50, 100)) for _ in range(400)]
    fp = sum(r == "rollback" for r, _ in goods) / len(goods)
    stuck = sum(r == "stuck" for r, _ in goods)
    caught = [s for r, s in bads if r == "rollback"]
    median = sorted(caught)[len(caught) // 2] if caught else "-"
    print(
        f"{players:4d} jugadores · versión buena revertida por error: {fp:.1%} (atascadas {stuck}) · "
        f"mala detectada: {len(caught) / len(bads):.0%}, mediana {median} s"
    )
