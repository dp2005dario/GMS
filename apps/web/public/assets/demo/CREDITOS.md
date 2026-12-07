# Contenido propio de la demo del museo (pantalla 7)

Todo lo de esta carpeta lo genera GMS sin nada de fuera y es **CC0** (dominio público):

| Archivo | Qué es | Cómo se genera |
| --- | --- | --- |
| `espada-runica-v1.glb` · `v2` · `v3` | Espada rúnica: partes con nombre, textura 4K con runas, punto de agarre y colisión | `blender -b --factory-startup -P render/museo/espada.py` |
| `runas-de-la-hoja.jpg` | La textura de la hoja (4096 px), como asset de tipo textura | el mismo script |
| `icono-de-habilidad.png` | Icono de interfaz (512 px, con transparencia) | el mismo script |
| `golpe-de-espada.wav` · `ambiente-de-la-cripta.wav` | Sonidos sintetizados (el ambiente, a 22,05 kHz y con silencio inicial a propósito) | `python3 render/museo/sonidos.py` |
