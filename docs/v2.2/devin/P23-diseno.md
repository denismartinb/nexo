# P23 · Diseño con rúbrica en dev19 (sombra y luego M2-b)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`). **Tope: 4 $** (una web encendida; la sombra no hace llamadas a modelos de más). Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P23 o posterior) trae `design.rubric` (apagada por defecto):

- **Sombra:** el verificador ejecuta además `browser-audit.mjs --design` y registra `{"event":"design.shadow","count":…,"kinds":[…]}` sin cambiar nada: objetivos táctiles de 44 px en móvil, tipografía del sistema, modo oscuro y su contraste, y el escáner de marcas (fuentes SF, logotipo U+F8FF, recursos de apple.com, nombres como «iPhone» o «Apple» en la interfaz).
- **Encendida:** el agente recibe la guía (`services/runner/prompts/design-guide.md`); esos problemas bloquean la entrega; la revisión con visión ve también las capturas en oscuro y usa la rúbrica de M2-b (jerarquía, espaciado, tipografía, 44 px, estados vacíos, contraste AA en los dos modos, sin recursos de marca).

No toques ramas, PR ni despliegues `devin/*` ni `v21-r*`.

## 0 · Despliegue

Construye la imagen de plantillas del Runner (`services/runner/templates/Dockerfile`: lleva `verification/design.mjs`) y despliega API, callbacks, Runner y broker de la rama como en la tanda de P05.

## A · Sombra (sin coste extra)

1. `PATCH /v1/flags {"name":"design.rubric","mode":"shadow","scope":"user"}` solo para Denis. **Si vas a correr P21 o P22 en el mismo despliegue, hazlo con la sombra puesta**: así se mide sin gastar más.
2. De cada entrega web, pega las líneas `design.shadow` (ronda, `count` y `kinds`) y si la misión se entregó igual que sin bandera.

## B · Encendida (M2-b)

1. `PATCH … "mode":"on"`.
2. Misión con el literal de M2: «Desarrolla una webapp que permita almacenar gastos personales, clasificarlos y enviar alertas por email. Diseña también la UX inspirada en la UI/UX de Apple». Debe:
   - pasar el verificador (pega los `problems` de cada ronda; los que empiezan por `Diseño ·` o `Marca:` deben desaparecer en la última);
   - no nombrar marcas en la interfaz pese al «inspirada en Apple» del encargo;
   - llegar con modo oscuro, `system-ui` y controles de 44 px.
3. Abre la vista previa a 390 y 1440 px, en claro y en oscuro (preferencias del sistema), y puntúa tú la rúbrica de M2-b del 1 al 5 por punto. Pega las cuatro capturas.

## Al acabar

Si B pasó sin rondas agotadas, deja `design.rubric` en `on` para Denis; si no, en `shadow`. Revoca credenciales.

## Qué quiero recibir

- De A: las líneas `design.shadow` por misión.
- De B: problemas por ronda, las cuatro capturas, tu puntuación de la rúbrica, coste (`model.call`) y minutos de la misión.
