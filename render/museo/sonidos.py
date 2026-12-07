"""Sonidos de la demo del museo, sintetizados (CC0, del propio GMS): sin grabaciones de fuera.

- golpe-de-espada.wav: 48 kHz, mono, 16 bits. Silbido (ruido filtrado) y el «clang» del metal. Pasa la revisión.
- ambiente-de-la-cripta.wav: 22,05 kHz, estéreo, con 0,4 s de silencio al principio. A propósito: la revisión
  automática avisa de la frecuencia y del silencio (así se ve en la demo qué mira).

Deterministas (semilla fija). Uso: python3 render/museo/sonidos.py [carpeta]
"""

import math
import random
import struct
import sys
from pathlib import Path

SALIDA = Path(__file__).resolve().parents[2] / "apps/web/public/assets/demo"


def guardar(ruta: Path, rate: int, canales: list[list[float]]) -> None:
    frames = len(canales[0])
    datos = bytearray()
    for i in range(frames):
        for canal in canales:
            v = max(-1.0, min(1.0, canal[i]))
            datos += struct.pack("<h", round(v * 32767))
    n = len(canales)
    cabecera = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + len(datos),
        b"WAVE",
        b"fmt ",
        16,
        1,
        n,
        rate,
        rate * n * 2,
        n * 2,
        16,
        b"data",
        len(datos),
    )
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_bytes(cabecera + datos)
    print(f"{ruta.name}: {frames / rate:.2f} s, {rate} Hz, {n} canal(es), {(len(cabecera) + len(datos)) / 1e3:.0f} kB")


def paso_bajo(señal: list[float], corte: float, rate: int) -> list[float]:
    a = 1 - math.exp(-2 * math.pi * corte / rate)
    out, y = [], 0.0
    for x in señal:
        y += a * (x - y)
        out.append(y)
    return out


def golpe(rate: int = 48000) -> list[float]:
    rng = random.Random(11)
    n = int(0.9 * rate)
    ruido = [rng.uniform(-1, 1) for _ in range(n)]
    # Silbido: ruido cuyo filtro se abre y se cierra (la hoja cortando el aire), 0–0,35 s
    silbido, y = [], 0.0
    for i, x in enumerate(ruido):
        t = i / rate
        corte = 300 + 5000 * math.sin(math.pi * min(t / 0.35, 1)) ** 2
        a = 1 - math.exp(-2 * math.pi * corte / rate)
        y += a * (x - y)
        silbido.append(y * math.sin(math.pi * min(t / 0.35, 1)) * 0.9)
    # Clang a los 0,3 s: parciales inarmónicos que se apagan
    parciales = [(523.0, 1.0, 3.0), (1187.0, 0.6, 4.5), (1931.0, 0.45, 6.0), (2754.0, 0.3, 8.0), (3710.0, 0.2, 11.0)]
    señal = []
    for i in range(n):
        t = i / rate
        v = silbido[i]
        if t >= 0.3:
            dt = t - 0.3
            v += 0.5 * sum(amp * math.exp(-dt * dec) * math.sin(2 * math.pi * f * dt) for f, amp, dec in parciales)
        señal.append(v)
    pico = max(abs(v) for v in señal)
    return [v / pico * 0.8 for v in señal]  # −1,9 dBFS: sin saturar


def ambiente(rate: int = 22050, segundos: float = 8.0) -> list[list[float]]:
    rng = random.Random(23)
    n = int(segundos * rate)
    silencio = int(0.4 * rate)
    viento = [paso_bajo([rng.uniform(-1, 1) for _ in range(n)], 220, rate) for _ in range(2)]
    gotas = [(rng.uniform(1.0, segundos - 0.5), rng.uniform(900, 1500), rng.choice((0, 1))) for _ in range(7)]
    canales = [[], []]
    for i in range(n):
        t = i / rate
        if i < silencio:
            canales[0].append(0.0)
            canales[1].append(0.0)
            continue
        entrada = min(1.0, (i - silencio) / rate)
        dron = 0.18 * math.sin(2 * math.pi * 55 * t) + 0.12 * math.sin(2 * math.pi * 82.4 * t + 0.6 * math.sin(0.3 * t))
        dron *= 0.75 + 0.25 * math.sin(2 * math.pi * 0.12 * t)
        for c in (0, 1):
            v = dron + 2.2 * viento[c][i]
            for inicio, f, lado in gotas:
                dt = t - inicio
                if 0 <= dt < 0.25:
                    v += (0.35 if lado == c else 0.15) * math.exp(-dt * 22) * math.sin(2 * math.pi * f * (1 - dt) * dt)
            canales[c].append(v * entrada * 0.6)
    pico = max(abs(v) for canal in canales for v in canal)
    return [[v / pico * 0.7 for v in canal] for canal in canales]


def main() -> None:
    salida = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else SALIDA
    guardar(salida / "golpe-de-espada.wav", 48000, [golpe()])
    guardar(salida / "ambiente-de-la-cripta.wav", 22050, ambiente())


main()
