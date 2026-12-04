# Modelos de Sketchfab

| Archivo | Modelo | Autor | Licencia | Fuente |
| --- | --- | --- | --- | --- |
| `mad-a14.glb` | car concept MAD A14 (diseño original, emblema propio del autor) | carmodifier · diseño de Mohammad Ali Derogar | **CC BY-NC 4.0** (solo uso no comercial, citando al autor) | https://sketchfab.com/3d-models/car-concept-mad-a14-e64f22cef9604f8e9193cd78b07ee87f |
| `thornwarden.glb` | THORNWARDEN — The Armored Grove (criatura original, generada con IA; jefe final de la demo) | 6 · Atahan Danaci (https://sketchfab.com/Atahan.Danaci) | **CC BY 4.0** (uso comercial permitido, citando al autor) | https://sketchfab.com/3d-models/thornwarden-the-armored-grove-63be3d4c4d104bdf8fc45462cce8d2ce |

**Aviso:** CC BY-NC no permite uso comercial. Sirve para la demo y el portfolio; si GMS se usara
comercialmente (fase 7), hay que sustituir este modelo por uno CC0/CC BY o propio.

**Copia adaptada en el juego:** `../cars/mad-a14.glb` es el coche del jugador en Circuito Cronos. Es la variante
«Steam» que generó el museo de assets de GMS a partir del original: 520.240 → 46.329 triángulos, texturas en KTX2 y
geometría comprimida con meshopt; 20 MB → 1,6 MB. Misma licencia (CC BY-NC 4.0); el juego muestra el crédito
mientras se conduce.

Crédito MAD A14: This work is based on "car concept MAD A14" (https://sketchfab.com/3d-models/car-concept-mad-a14-e64f22cef9604f8e9193cd78b07ee87f) by carmodifier, design by Mohammad Ali Derogar, licensed under CC-BY-NC-4.0 (http://creativecommons.org/licenses/by-nc/4.0/). Changes: optimized (simplified geometry, KTX2 textures, meshopt compression).

Crédito Thornwarden: This work is based on "THORNWARDEN — The Armored Grove" (https://sketchfab.com/3d-models/thornwarden-the-armored-grove-63be3d4c4d104bdf8fc45462cce8d2ce) by 6 (https://sketchfab.com/Atahan.Danaci) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

Los `.glb` de esta carpeta no están en git (pesan demasiado): se descargan con `sh scripts/assets-demo.sh`,
que comprueba su sha256 (`scripts/assets-demo.sha256`).
