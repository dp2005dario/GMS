# Fase 6 · Prompts para generar imágenes

Las imágenes las genera Darío con ChatGPT o Gemini. Yo las recorto, las optimizo y las coloco.

Reglas para todas:
- Personas y personajes **inventados**. Nunca gente real, famosos ni personajes de otras compañías.
- Si una cara recuerda a alguien conocido, se repite.
- Guarda cada imagen con el nombre que se indica y déjalas en `docs/imagenes-generadas/` (fuera de `docs/pantallas/`, que es solo la referencia), sin tocarlas. Yo las paso
  a WebP y las muevo a su sitio.

---

## 1 · Avatares de la demo (bloque 6.1)

Abre **un solo chat** y pega primero este mensaje de estilo. Así todos los retratos salen coherentes:

```
For this whole conversation you create profile photos for FICTIONAL people (they must not resemble any real person
or celebrity). Rules for every image:
- Square 1:1, 1024×1024, photorealistic head-and-shoulders portrait, looking at the camera, natural friendly expression.
- Dark studio background (deep navy-black #0A0C11) with a very subtle violet rim light on one side and soft key light.
- Casual professional clothes of a video game studio (t-shirt, hoodie, shirt, jacket), no logos, no text.
- Shallow depth of field, sharp eyes, natural skin texture, no heavy retouching, no accessories that hide the face.
- Same camera distance and framing in every portrait so they look like one team.
Reply only "Listo".
```

Después, **un mensaje por persona**. Espera a que salga cada imagen antes de pegar el siguiente:

| Archivo | Prompt |
| --- | --- |
| `noelia.png` | `Portrait: Noelia, creative director, Spanish woman in her early 40s, shoulder-length dark brown wavy hair, confident warm smile, black turtleneck.` |
| `jorge.png` | `Portrait: Jorge, producer, Spanish man in his late 30s, short black hair, trimmed beard, light blue shirt with rolled sleeves.` |
| `marcos.png` | `Portrait: Marcos, 3D artist, man in his early 30s, curly light brown hair, round glasses, grey hoodie.` |
| `javier.png` | `Portrait: Javier, programmer, man in his late 20s, short dark hair with fade, clean-shaven, dark green t-shirt.` |
| `pablo.png` | `Portrait: Pablo, QA tester, man in his mid 20s, messy blond hair, light stubble, navy hoodie, relaxed smile.` |
| `sara.png` | `Portrait: Sara, freelance animator, woman in her late 20s, long auburn hair in a loose ponytail, denim jacket.` |
| `lucia.png` | `Portrait: Lucía, producer, woman in her mid 30s of North African descent, black hair in a bun, white blouse, calm expression.` |
| `ana.png` | `Portrait: Ana, release manager, woman in her early 30s of East Asian descent, straight black bob haircut, burgundy sweater.` |
| `rafa.png` | `Portrait: Rafa, technical artist, Black man in his mid 30s, short twists, warm smile, olive overshirt.` |
| `invitado-1.png` | `Portrait: a young adult guest player, woman in her early 20s of Latin American descent, curly dark hair, violet hoodie.` |
| `invitado-2.png` | `Portrait: a young adult guest player, man in his early 20s of South Asian descent, short black hair, black t-shirt, headphones around the neck.` |
| `invitado-3.png` | `Portrait: a guest player, non-binary person in their late 20s, short dyed teal hair, grey bomber jacket.` |

Si alguna sale con otro encuadre o con otro fondo, pídele: `Same person, but with exactly the same framing, background and lighting as the previous portraits.`

---

## 2 · Elenco de la portada (bloque 6.3)

Para el efecto de profundidad (parallax), el elenco se genera **en capas**: el fondo y cada grupo de personajes por
separado, con fondo liso para poder recortarlos.

**Primero**, en un chat nuevo, adjunta `docs/pantallas/imagenes/10-portada-a-hero-elenco.png` y pega:

```
This attached image is the approved hero of my website. I need it split into layers for a parallax effect.
Keep EXACTLY the same characters, designs, colors and lighting. Reply only "Listo".
```

**Después**, uno a uno:

| Archivo | Prompt |
| --- | --- |
| `elenco-fondo.png` | `Generate ONLY the background of the attached hero (the dark environment, glow and light rays), with NO characters and NO text, 16:9, 2560×1440.` |
| `elenco-centro.png` | `Generate ONLY the characters in the center row of the attached hero (the knight with the glowing sword and the giant crystal golem), same poses and lighting, on a plain flat pure green background (#00FF00), no text, 16:9, 2560×1440.` |
| `elenco-izquierda.png` | `Generate ONLY the characters on the left side of the attached hero, same poses and lighting, on a plain flat pure green background (#00FF00), no text, 16:9, 2560×1440.` |
| `elenco-derecha.png` | `Generate ONLY the characters on the right side of the attached hero, same poses and lighting, on a plain flat pure green background (#00FF00), no text, 16:9, 2560×1440.` |

Si las capas no coinciden bien con la imagen original, no pasa nada: usaré la imagen completa con un parallax más
suave (la imagen entera se mueve un poco y los brillos van en una capa propia hecha por código).
