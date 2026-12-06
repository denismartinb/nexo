# Auditoría Brisa

Desde `apps/web`, con Chromium de Playwright instalado y la app local en marcha:

```sh
node tests/visual/artboards.mjs /ruta/al/plan/diseno-brisa/fuente tests/visual/reference
node tests/visual/audit.mjs http://127.0.0.1:8080 tests/visual/reference
```

Las referencias son **reconstrucciones estáticas de diagnóstico**, no capturas del runtime original. Se fijan el reloj y el movimiento reducido; no se dibuja la Z. El shim interpreta `sc-if`, `sc-for` e interpolaciones, pero no ejecuta manejadores ni ciclos de vida. Por ejemplo, en escritorio `componentDidMount(){startV3(this);zStart(this)}` inicia el cronómetro de las misiones y las partículas. Sin él, `state` inicia la vista que queremos medir, pero no reproduce su trayectoria en Play. En Inicio móvil se aplica `box-sizing:border-box` a la reserva de 330 px: sin él, su padding desplaza el compositor 2 px respecto de §4.

Las cajas principales de escritorio y móvil coinciden con §§3–4 dentro de ±1 px. La auditoría intercepta las API en Playwright con el reloj, los temas, las rutinas y el cartel del prototipo; no carga estos datos en la aplicación fuera de la prueba. Comprueba DPR 1 y 2 para geometría y compara píxeles a DPR 1. Informa del RGB exacto (también por bandas) y de pixelmatch, con el mismo comparador PNG de `toHaveScreenshot`, `threshold: 0.1` y exclusión de antialiasing predeterminada. El umbral del plan es ≤0,5 % de píxeles de la imagen: se aplica a pixelmatch para el código de salida y también se informa si pasa en RGB exacto. No sustituir las referencias por capturas de la app. Esta auditoría no se ejecuta en CI.

Solo para pixelmatch, si en el héroe de Inicio ningún canal RGB cambia en más de 8 niveles, ese píxel se trata como antialiasing. La zona que ocupa el compositor queda fuera de esa regla. `heroAntialiasPixels` cuenta esos píxeles; ni los PNG guardados ni el RGB estricto se alteran.

En el editor, `contentRegions` identifica las regiones de contenido no equivalente. `pixelmatchWithoutContent` es un diagnóstico secundario: copia los píxeles de referencia solo dentro de esas regiones y divide por el área restante. No modifica los PNG ni el cumplimiento del 0,5 %, que se comprueba en la vista completa.
