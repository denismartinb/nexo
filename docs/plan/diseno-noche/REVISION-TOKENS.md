# Revisión de Noche

Fuente: `fuente/FocoZDNoche.dc.html` y `fuente/FocoZDNocheMovil.dc.html`. Se conservan las fuentes originales, incluidos sus defectos, como referencia; no se importa su código en la aplicación.

## Los nueve valores «REVISAR»

| Token | Decisión y referencia visual |
|---|---|
| `--nx-surface` | `#232934`: panel, fichas y composer. |
| `--nx-ink-inverse` | `#232934`: texto del botón de pedir y de la burbuja clara del usuario. |
| `--nx-hero-word` | `#E6EAF0`: letras `.wordL`; no se copia el color oscuro invisible del contenedor. |
| `--nx-back-btn` | `rgba(35,41,52,.95)`: botón de volver en el chat de escritorio. |
| `--nx-cta-poster` | `rgba(35,41,52,.92)`: CTA del cartel, escritorio y móvil. |
| `--nx-skeleton-bg` | `rgba(35,41,52,.6)`: miniatura de la entrega en escritorio. |
| `--nx-tag-on-dark-14` | `rgba(35,41,52,.14)`: velo de superficie, no texto apagado. |
| `--nx-tag-on-dark-22` | `rgba(35,41,52,.22)`: misma regla de superficie con su alfa original. |
| `--nx-sweep-gradient` | `rgba(35,41,52,.85)`: brillo de superficie; se conserva la alfa. |

El texto de la cabecera usa tinta `#E6EAF0`, no superficie. El resplandor frost conserva exactamente la sombra clara de la fuente. Se corrige `#232934-space` sin trasladar el defecto al producto.

## Alcance y verificación

- El selector de apariencia es de cuenta: `GET/PATCH /v1/me/settings`, identidad del contexto verificado, almacenamiento aislado por usuario y colección prefijada; el navegador no elige ningún uid.
- El arranque aplica la preferencia antes del CSS; la CSP del documento autoriza el hash del script real de la compilación y no habilita `unsafe-inline` para la aplicación.
- Los previews web usan documentos HTTP privados, con CSP y origen opaco independientes. Así los scripts propios del artifact no obligan a relajar la CSP de Nexo ni heredan su tema. Documentos/tablas conservan tokens claros dentro de `.nx-generated`.
- La Z observa cambios de `data-theme` y repinta con la nueva paleta, sin regenerar puntos ni reiniciar su reloj. El halo se lee del token RGB.
- El lint recorre las importaciones del producto y de Stories; falla ante hex/rgb/rgba fuera de los dos archivos de tokens. La demo y los estilos históricos desconectados no forman parte del producto.
- E2E cubre ambos viewports, el primer documento oscuro bajo CSP, geometría exacta, cambios del sistema, persistencia, paleta de canvas y contenido generado. Los perfiles de esos tests se aíslan por página para no interferir entre workers; los tests HTTP verifican la persistencia real y la separación entre usuarios.
- Storybook ofrece Sistema/Claro/Oscuro. `npm run screenshots` genera Inicio, Chat y lienzo con los dos temas, en escritorio y móvil.

La prueba local no sustituye la comprobación autenticada en dev19: IAP requiere el login legítimo del titular. Este cambio no completa las fases pendientes del agente.
