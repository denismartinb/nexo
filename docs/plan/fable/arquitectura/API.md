# Nexo · Contrato de API (objetivo)

Prefijo `/v1`. Toda ruta exige sesión y opera sobre el `uid` autenticado. Las rutas actuales de `services/api/server.ts` se migran a estas; mantén las antiguas como alias hasta que la web nueva esté desplegada y bórralas en F5.

## Sesión y usuario
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/me` | Perfil, ajustes, contadores (`attentionOpen`, `running`, `routinesActive`) |
| PATCH | `/me/settings` | `quality`, `timezone`, `budgets`, `notifications` |
| GET/POST/DELETE | `/me/policies` | Reglas de auto-aprobación |
| GET/POST/DELETE | `/me/memory` | Ver, añadir con `{ text }` y borrar recuerdos con `?id=` |
| PATCH/DELETE | `/me/memory/{id}` | Editar con `{ text }` o borrar un recuerdo propio |
| PATCH | `/me/review` | Activar o desactivar el repaso diario con `{ enabled }`; está desactivado por defecto |
| GET | `/me/suggestions` | Estado del repaso y hasta tres sugerencias pendientes |
| POST | `/me/suggestions/{id}` | `{ choice: 'accept'|'dismiss' }`. Aceptar crea una misión idempotente; descartar guarda la preferencia |
| POST | `/me/devices` | Registrar suscripción push |

## Stream
| GET | `/stream` | SSE único por usuario. Eventos `mission.*` (con `missionId`), `counters`, `routine.*`. Soporta `Last-Event-ID`. Latido cada 15 s. |

## Misiones
| Método | Ruta | Descripción |
|---|---|---|
| POST | `/missions` | `{ goal, attachments?, projectId? }` + `Idempotency-Key`. Sin modelo ni formato: lo decide el agente. Máx. 20.000 caracteres |
| GET | `/missions?state=&cursor=` | Lista paginada, documento ligero |
| GET | `/missions/{id}` | Documento raíz + últimos 200 eventos + adjuntos |
| GET | `/missions/{id}/events?after=` | Paginación de eventos |
| POST | `/missions/{id}/messages` | `{ text, attachments? }`. Corrige, continúa o reabre |
| POST | `/missions/{id}/control` | `{ action: 'pause'|'resume'|'cancel'|'retry' }` |
| GET | `/missions/{id}/artifacts/{aid}` | Metadatos + URL firmada |
| GET | `/missions/{id}/browser` | Estado de la sesión de navegador; `POST …/browser/takeover`, `…/release`, `…/input` |

## Atención
| Método | Ruta | Descripción |
|---|---|---|
| GET | `/attention?state=open` | Todas las misiones del usuario. Alimenta contadores y tarjetas del chat; Brisa no tiene página de bandeja |
| POST | `/attention/{id}/resolve` | `{ choice, edit?, remember? }`. `remember: true` crea una política |

## Rutinas
| Método | Ruta | Descripción |
|---|---|---|
| GET/POST | `/routines` | Crear con `{ text }` (lenguaje natural, lo interpreta el agente) o con `{ title, instruction, trigger }` |
| PATCH/DELETE | `/routines/{id}` | Editar, pausar, borrar |
| POST | `/routines/{id}/run` | Ejecutar ahora |
| GET | `/routines/{id}/runs` | Historial |
| POST | `/hooks/{routineId}` | Webhook entrante firmado (sin sesión) |

## Conexiones
| GET | `/connections` | Catálogo y estado |
| POST | `/connections/{provider}/start` → URL de OAuth; `GET /connections/{provider}/callback`; `DELETE /connections/{provider}` |

## Proyectos y sitios
| GET | `/projects`, `/projects/{id}` | Versiones y URL |
| POST | `/projects/{id}/publish` `{ version }`, `/projects/{id}/rollback` `{ version }` | Publicar y volver atrás |

## Subidas
| POST | `/uploads` | Devuelve URL firmada y `attachmentId`. Máx. 25 MB por archivo |

## Internas (identidad de servicio, no expuestas)
`POST /internal/runner/start`, `POST /internal/runner/heartbeat-sweep`, `POST /internal/routines/fire`, `POST /internal/routines/sweep`.

## Errores
`400 invalid_request`, `401 unauthenticated`, `403 forbidden`, `404 not_found`, `409 conflict`, `413 too_large`, `429 budget_exceeded | rate_limited`, `503 unavailable`. El campo `message` está escrito para mostrarse tal cual al usuario.
