# P21 · Apps locales en dev19 (I-P1, publicación, verificador que usa la app)

Prompt para la sesión local de Claude Code de Denis (con su `gcloud`), **después de P05**. **Tope: 5 $.** Avisa antes de superarlo.

## Contexto

La rama `claude/zealous-mayer-ptvxdx` (commit de P21 o posterior) trae, detrás de `apps.publish` (apagada por defecto):

- en la plantilla web, `src/lib/store.ts` (datos en el navegador con versión, migraciones, exportar y borrar) y `DATA.md`;
- con la bandera encendida, el agente recibe la guía y el verificador audita **como app**: escritorio y recorrido con la política del sitio publicado (se puede guardar), móvil con la de la vista previa (caja de arena), y **ejecuta `nexo-flow.json`** (crear, recargar, comprobar). Si la app guarda datos y no hay recorrido, o falla, no se entrega.

Sin bandera, los sitios publicados ya llevan su política: con subdominio propio pueden guardar en el navegador; en dirección compartida, caja de arena.

**Para publicar hace falta un dominio.** Cada app necesita su propio origen (`<app>.<dominio>`): si compartieran origen, una app podría leer los datos de otra en el navegador de quien las visite. Terraform ya lo tiene todo (certificado comodín con autorización DNS, IP y balanceador); falta el dominio.

## 0 · Antes (Denis)

Elige un subdominio que controles para las apps de dev19, por ejemplo `apps-dev.<tu dominio>`. No hace falta comprarlo: basta con poder crear dos registros DNS en él. Si no hay ninguno disponible, dilo y salta la parte B: P21 se prueba igual con la vista previa.

## A · App con datos (vista previa)

1. Despliega API, callbacks, Runner y broker de la rama como en la tanda de P05. No toques nada de Devin.
2. `PATCH /v1/flags {"name":"apps.publish","mode":"on","scope":"user"}` solo para Denis (con `engine.runner` encendida si P05 quedó bien).
3. Misión: «Hazme una app para apuntar mis gastos: concepto, importe y categoría, con el total del mes. Que los datos se queden guardados en mi navegador». Debe:
   - usar `createStore` y escribir `nexo-flow.json` con crear, recargar y comprobar;
   - pasar el verificador con la línea `Navegador` sin problemas (pega los `problems` de cada ronda si hubo varias);
   - en la vista previa de Nexo, mostrar el aviso «Vista previa: los datos no se guardan al recargar».
4. Segundo mensaje en la misma misión: «Añade una columna de notas». La versión 2 debe subir `version` del almacén con su migración (pega el diff de `store` y la migración).

## B · Publicación (solo con dominio)

1. `terraform apply` en `infra/terraform/envs/dev` con `sites_domain = "<subdominio>"` y la imagen de la pasarela de proyectos que ya usa la vista previa. **Si el plan toca algo que no sea de `sites.tf`, no apliques** y pégalo.
2. `terraform output sites_dns`: crea en tu DNS el registro de `authorization` (CNAME) y un registro `A` comodín `*.<subdominio>` a `wildcard_address`. Espera a que el certificado quede `ACTIVE` (puede tardar hasta una hora).
3. Publica la app de A desde la web (pide OK). Abre la URL en el móvil: añade un gasto, recarga y debe seguir; en otra app publicada no debe verse. Pega las cabeceras de la respuesta (`curl -sI https://<app>.<subdominio>/`): `Content-Security-Policy` sin `sandbox`, con `connect-src 'self'` y `frame-ancestors 'none'`.

## Al acabar

Deja `apps.publish` encendida para Denis si A fue bien; si no, `mode: null`. Revoca credenciales.

## Qué quiero recibir

- Del paso A.3: `nexo-flow.json`, el resultado del verificador por ronda y una captura de la vista previa con el aviso.
- Del A.4: el diff del almacén y la migración.
- De B: la URL publicada, las cabeceras y si el dato sobrevivió a recargar en el móvil.
- Gasto total.
