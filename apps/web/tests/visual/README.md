# Auditoría Brisa

Desde `apps/web`, con Chromium de Playwright instalado y la app local en marcha:

```sh
node tests/visual/artboards.mjs /ruta/al/plan/diseno-brisa/fuente tests/visual/reference
node tests/visual/audit.mjs http://127.0.0.1:8080 tests/visual/reference
```

Las referencias son **reconstrucciones estáticas de diagnóstico**, no capturas del runtime original. Se fijan el reloj y el movimiento reducido; no se dibuja la Z. El shim interpreta `sc-if`, `sc-for` e interpolaciones, pero no ejecuta manejadores ni ciclos de vida. Por ejemplo, en escritorio `componentDidMount(){startV3(this);zStart(this)}` inicia el cronómetro de las misiones y las partículas. Sin él, `state` inicia la vista que queremos medir, pero no reproduce su trayectoria en Play. En Inicio móvil se aplica `box-sizing:border-box` a la reserva de 330 px: sin él, su padding desplaza el compositor 2 px respecto de §4.

Las cajas principales de escritorio y móvil coinciden con §§3–4 dentro de ±1 px. La comparación RGB estricta no cumple el 0,5 %: no es una prueba verde ni se ejecuta en CI. En la app revisada, todavía hay diferencias en la barra/columnas del editor, el tamaño del cartel móvil y la jerarquía del chat. También difieren los datos y las secciones del prototipo que F4 no replica. No sustituir estas referencias por capturas de la app para hacer pasar el umbral.
