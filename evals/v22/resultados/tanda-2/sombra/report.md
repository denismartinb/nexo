# Tanda 2 · B (sombra, parcial)

- Inicio UTC: 2026-12-08T02:49:25.871Z.
- El driver no emitió hora de fin. La API registró la cancelación a las 02:56:57.725 UTC.
- Gasto incremental registrado por el driver: 0 USD (7,60 USD acumulados al inicio y en la última línea). La API también registra 0 céntimos para la misión. No es una cifra de Facturación.

| Caso | Resultado | missionId |
| --- | --- | --- |
| M1-literal | No aprobado: agotó la espera en `running`; se canceló al limpiar. | `5f024375e31a1da4bcca4824ad59d73ada3bae0112a175531e5dfcf52b16cfa5` |
| M1-a, M3-a, QA-01, QA-13, QA-16, QA-20 | No ejecutados | — |

El helper no pudo escribir el primer punto de control: referenciaba `budgetUsd`, pero el parámetro se llama `budget`. El error posterior al restablecer las banderas ocultó el error original. No se reintentó el caso. La fase C no arrancó y no se capturó su `attention.json`.

Se verificaron ambas banderas apagadas y ninguna misión ni rutina activa. Este informe recoge la salida del driver y el estado consultado por IAP; no contiene un diagnóstico de por qué la misión no avanzó.
