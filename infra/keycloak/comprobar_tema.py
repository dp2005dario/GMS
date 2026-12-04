"""Comprueba el tema de Keycloak de GMS (fase 6.2). Lo pasa la CI en el job «compose».

- Cada clave propia (gms…) que usan las plantillas existe en español y en inglés.
- Ningún archivo de textos repite una clave (la segunda pisaría a la primera sin avisar).
- Español e inglés tienen las mismas claves propias.
- Con --jar (los temas de Keycloak, org.keycloak.keycloak-themes-<versión>.jar), además: el español del tema traduce
  todas las claves de acceso y de correo que trae Keycloak en inglés. Así una versión nueva de Keycloak con textos
  nuevos no deja frases en inglés a medias.

Uso: python3 infra/keycloak/comprobar_tema.py [--jar ruta/al/keycloak-themes.jar]
"""

import argparse
import re
import sys
import zipfile
from pathlib import Path

TEMA = Path(__file__).parent / "themes" / "gms"
CLAVE = re.compile(r"""msg\(\s*["']([A-Za-z0-9_.-]+)["']""")


def leer(texto: str) -> tuple[dict[str, str], list[str]]:
    claves: dict[str, str] = {}
    repetidas: list[str] = []
    seguida = False
    for linea in texto.splitlines():
        if seguida:  # continuación con «\» al final de la línea anterior
            seguida = linea.endswith("\\")
            continue
        if not linea.strip() or linea.lstrip().startswith(("#", "!")):
            continue
        clave, _, valor = linea.partition("=")
        clave = clave.strip()
        if clave in claves:
            repetidas.append(clave)
        claves[clave] = valor
        seguida = linea.endswith("\\")
    return claves, repetidas


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")  # la consola de Windows no es UTF-8 por defecto
    parser = argparse.ArgumentParser()
    parser.add_argument("--jar", type=Path)
    args = parser.parse_args()
    errores: list[str] = []

    for tipo in ("login", "email"):
        es, rep_es = leer((TEMA / tipo / "messages" / "messages_es.properties").read_text(encoding="utf-8"))
        en, rep_en = leer((TEMA / tipo / "messages" / "messages_en.properties").read_text(encoding="utf-8"))
        errores += [f"{tipo}: clave repetida en español: {c}" for c in rep_es]
        errores += [f"{tipo}: clave repetida en inglés: {c}" for c in rep_en]
        propias_es = {c for c in es if c.startswith("gms")}
        propias_en = {c for c in en if c.startswith("gms")}
        errores += [f"{tipo}: {c} está en español pero no en inglés" for c in sorted(propias_es - propias_en)]
        errores += [f"{tipo}: {c} está en inglés pero no en español" for c in sorted(propias_en - propias_es)]
        for plantilla in sorted((TEMA / tipo).rglob("*.ftl")):
            for clave in CLAVE.findall(plantilla.read_text(encoding="utf-8")):
                if clave.startswith("gms") and clave not in propias_es:
                    errores.append(f"{plantilla.relative_to(TEMA)} usa {clave}, que no está en los textos")

        if args.jar:
            with zipfile.ZipFile(args.jar) as jar:
                base = jar.read(f"theme/base/{tipo}/messages/messages_en.properties").decode("utf-8")
            faltan = sorted(set(leer(base)[0]) - set(es))
            errores += [f"{tipo}: falta traducir {c} (Keycloak la trae en inglés)" for c in faltan]

    for error in errores:
        print("✗", error)
    print("✓ Tema de Keycloak: textos completos" if not errores else f"{len(errores)} problemas")
    return 1 if errores else 0


if __name__ == "__main__":
    sys.exit(main())
