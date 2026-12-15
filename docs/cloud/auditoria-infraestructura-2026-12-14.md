# La Federala — Auditoría de infraestructura y FinOps

| Campo | Valor |
|---|---|
| Fecha de corte | 14 de diciembre de 2026 |
| Responsable | Santiago Talavera |
| Issue | [#415 — Leer Billing, créditos y configuración efectiva de staging](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/415) |
| Referencia | Diagnóstico integral y plan de preparación para producción v1.0, A7-005, A7-002 y §10 |
| Entorno auditado | Staging (`la-federala-staging-utn`), región `southamerica-east1` |
| Estado del informe | Propuesta de cierre con salvedad de acceso a Billing de staging; pendiente de revisión del equipo |

## 1. Objetivo, alcance y método

La auditoría establece una referencia técnica y económica verificable para preparar la infraestructura productiva independiente. Contrasta la configuración histórica de G5 y del diagnóstico v1.0 con la configuración efectiva de staging, sus costos y la versión desplegada; adicionalmente constata la disponibilidad de créditos en la cuenta destinada a producción.

Se realizaron dos relevamientos asistidos por Codex con consultas de solo lectura a GCP y GitHub, y una revisión humana de los informes y créditos de Cloud Billing. La ventana de observación técnica fue el 14/12/2026, de 16:42 a 16:46 (America/Argentina/Buenos_Aires). Los costos se relevaron el mismo día. Las consultas efectuadas por el agente y sus resultados se revisaron documentalmente; no se repitieron de forma independiente todas las operaciones.

No se modificaron recursos, permisos, tráfico, presupuestos, facturación, secretos ni datos de negocio. No se ejecutaron Jobs, despliegues o ensayos de recuperación. Este informe no acredita la preparación productiva integral ni sustituye las pruebas de las issues #407, #409, #416–#419 o la conciliación de datos.

**Convenciones:** «verificado» refiere a evidencia de consola, API o CLI reportada en los relevamientos; «documentado» refiere a antecedentes; «estimado» identifica cálculos o proyecciones, no compromisos de costo. Los datos se limitan al alcance y momento de observación. Se omiten identificadores de cuentas de facturación, direcciones, usuarios, credenciales y configuraciones sensibles no necesarias.

## 2. Resumen ejecutivo

- Staging está activo, con facturación habilitada. API, Jobs y Hosting corresponden al commit `bd8b7250ac4eb28b943599ef3587e51c1b483b44`, desplegado el 30/11/2026.
- Costo por uso observado entre el 01/11 y el 14/12: USD 32,47; Cloud SQL representa USD 32,32 (99,54 %). El consumo comienza el 21/11; noviembre no es un mes operativo completo.
- Presupuesto de staging: USD 50 mensuales, excluyendo créditos; alertas al 80 % y 100 % de consumo y al 100 % de consumo proyectado.
- Costo mensual de referencia derivado del ritmo diario observado: USD 43,20–44,64. Proyección de Billing para diciembre: USD 48,24. No constituyen una cotización productiva.
- El proyecto productivo ya existe y se encuentra vinculado a una cuenta de facturación distinta. La cuenta presenta USD 300 de crédito de bienvenida disponible (100 %), con vencimiento indicado para el 12/03/2027 y 88 días restantes al corte.
- La modalidad Free Trial es un riesgo de continuidad: debe resolverse la transición autorizada a facturación de pago antes de habilitar la operación real.
- El saldo y vencimiento de créditos de staging, y su configuración de exportación de Billing, no son verificables con los permisos disponibles. No se propone ampliar permisos sin necesidad operativa.

## 3. Infraestructura efectiva de staging

### 3.1. Inventario

En el ámbito consultado se verificaron: un servicio Cloud Run, dos Jobs, una instancia Cloud SQL, un bucket regional, un repositorio Artifact Registry, una tarea Scheduler, un sitio Firebase Hosting, cinco secretos (tres globales y dos regionales, solo metadatos), dos redes VPC, siete cuentas de servicio, tres pools WIF globales, cinco políticas de Monitoring y un presupuesto aplicable al proyecto. Los recursos regionales se consultaron en `southamerica-east1`; los conteos no representan una búsqueda exhaustiva en todas las regiones.

### 3.2. Cloud Run API

| Parámetro | Configuración efectiva |
|---|---|
| Servicio | `federala-staging-api` |
| CPU / memoria | 1 vCPU / 1 GiB |
| CPU idle / startup CPU boost | Habilitados |
| Mínimo de instancias | Sin valor explícito, equivalente a 0 |
| Máximo a nivel de servicio | 5 |
| Máximo de revisión activa | 1 |
| Concurrencia / timeout | 10 solicitudes por instancia / 60 s |
| Puerto / protocolo | 8080 / HTTP/1 |
| Ingreso | ALL |
| Invoker IAM Check | Deshabilitado |
| Red | Direct VPC egress, `PRIVATE_RANGES_ONLY` |
| Startup probe | TCP 8080; período y timeout 240 s; umbral de fallo 1 |
| Liveness / readiness | No se observaron probes configuradas en la revisión |
| Revisión lista y activa | `federala-staging-api-00016-vok`, 100 % del tráfico |

El máximo efectivo de la única revisión con tráfico es 1; no debe confundirse con el límite de servicio de 5. La API es externamente alcanzable sin comprobación IAM del invocador; esta auditoría no prueba la autorización de rutas de negocio. La protección por autenticación de aplicación y el rate limiting deben validarse en sus respectivos frentes. El smoke histórico de vida no acredita conectividad con PostgreSQL (#416).

### 3.3. Cloud SQL

| Parámetro | Configuración efectiva |
|---|---|
| Instancia | `federala-staging-db` |
| Estado / activación | RUNNABLE / ALWAYS |
| Motor / edición | PostgreSQL 17.12 / Enterprise |
| Tier | `db-g1-small` (CPU compartida) |
| Topología | Zonal, `southamerica-east1-c` |
| Disco | SSD, 20 GB |
| Crecimiento automático | Desactivado |
| Red | IP privada, sin IPv4 pública |
| Backups automáticos | Habilitados, ventana desde 06:00 UTC, retención de 7 backups |
| Ubicación efectiva de backups recientes | `us` |
| PITR | No acreditado como habilitado; la API omitió `pointInTimeRecoveryEnabled`, consistente con G5 (desactivado) |
| Retención de logs transaccionales | 7 días; no demuestra una ventana PITR utilizable |
| Protección contra eliminación | Habilitada |
| Último backup | Automático, exitoso, 14/12/2026, 06:20:36–06:22:37 UTC |

Se dispone de evidencia de backups exitosos, no de una restauración integral verificada. La configuración zonal, el almacenamiento fijo y la ubicación de copias deben evaluarse respecto del RPO/RTO acordado y los requisitos del Club.

#### Utilización observada

Período: 07/12/2026 19:40 UTC a 14/12/2026 19:40 UTC. 168 medias horarias por métrica; los extremos no representan picos instantáneos. Las series de conexiones se sumaron tras alineación horaria.

| Métrica | Mínimo horario | Media | Máximo horario |
|---|---:|---:|---:|
| CPU | 7,42 % | 7,99 % | 9,20 % |
| Memoria | 38,10 % | 38,65 % | 41,11 % |
| Disco | 0,8471 % | 0,8477 % | 0,8484 % |
| Conexiones PostgreSQL | 2,00 | 2,15 | 8,30 |

La carga observada es baja; `db-g1-small` puede evaluarse como candidato inicial, pero no se acredita capacidad productiva ni cumplimiento de SLA. Faltan carga representativa, concurrencia y latencia objetivo, picos de conexiones, carga simultánea de archivos, crecimiento de datos y requisitos de disponibilidad. No se recomienda cambiar el tier de staging a partir de estas medias.

### 3.4. Cloud Storage

| Control | Resultado |
|---|---|
| Ubicación / clase | SOUTHAMERICA-EAST1 / STANDARD |
| Uniform Bucket-Level Access | Habilitado |
| Public Access Prevention | Enforced |
| Vinculaciones IAM públicas directas | Ninguna para `allUsers` o `allAuthenticatedUsers` |
| Soft Delete | 7 días |
| Versionado | No habilitado |
| Política de retención / lifecycle | No observadas |
| CORS | Origen de Hosting de staging, GET, Content-Type, preflight 3600 s |

No se listaron ni descargaron objetos. La consulta IAM directa no constituye una evaluación exhaustiva de permisos heredados. Soft Delete no reemplaza un mecanismo de recuperación consistente entre base y archivos.

### 3.5. Jobs y Scheduler

| Parámetro | Vencimientos | Migraciones |
|---|---|---|
| Job | `federala-staging-expirations` | `federala-staging-migrate` |
| CPU / memoria | 1 vCPU / 512 MiB | 1 vCPU / 1 GiB |
| Timeout / reintentos | 600 s / 0 | 900 s / 0 |
| Última ejecución | 14/12, 12:00:11–12:00:26 UTC | 30/11, 18:36:40–18:36:52 UTC |
| Resultado | Exitoso, una tarea | Exitoso, una tarea |

Scheduler está habilitado con cron `0 9 * * *` y zona `America/Argentina/Buenos_Aires`. El último disparo del 14/12 obtuvo HTTP 200 y el Job terminó exitosamente; son evidencias distintas de aceptación del disparo y finalización de la carga. No se ejecutaron Jobs durante la auditoría.

### 3.6. Observabilidad e identidades

Se verificaron las cinco políticas habilitadas, asociadas a un canal de email habilitado. No se ensayó la entrega de notificaciones.

| Política | Condición efectiva |
|---|---|
| Cloud Run HTTP 5xx | Más de 2 respuestas 5xx sumadas en 5 min |
| Cloud Run Job Failure | Más de 0 fallos por serie en 5 min |
| Cloud Scheduler Job Failure | Evento `AttemptFinished` con severidad ERROR o superior |
| Cloud SQL Unavailable | Mínimo por minuto < 1 durante 10 min; datos faltantes activan condición |
| Cloud SQL Disk Utilization | Media por minuto > 80 % durante 15 min |

El provider WIF de GitHub Actions está activo. Se observaron condiciones de confianza sobre organización/repositorio, rama `main`, workflow `staging-cd.yml` y evento `workflow_dispatch`. Se verificaron vinculaciones IAM directas del deployer y de las identidades separadas de API, vencimientos, migraciones y Scheduler. No se evaluaron permisos efectivos heredados ni valores de secretos. La cuenta de la API posee `roles/aiplatform.user` a nivel de proyecto; corresponde confirmar su necesidad y mínimo privilegio productivo para reportes con IA.

## 4. Trazabilidad de la versión desplegada

| Evidencia | Resultado |
|---|---|
| Commit | `bd8b7250ac4eb28b943599ef3587e51c1b483b44` |
| Workflow | [staging-cd, run 46484982098](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46484982098), exitoso el 30/11/2026 |
| Revisión API | `federala-staging-api-00016-vok`, 100 % del tráfico |
| Digest API / vencimientos | `sha256:1e8dfe6ce07475d101bc13707f124249b8f39fa97221aad520a41bb64243c5bd` |
| Digest migraciones | `sha256:e0a4eaa2fa30000ab00b6e0a9f2d1b8100fde0e6534897d62215cd2c293f2bed` |
| Hosting | Versión `9e06da5a6f9cd68a`, release DEPLOY del 30/11/2026 18:39:05 UTC |

Los dos digests efectivos corresponden a manifiestos individuales en Artifact Registry, ambos etiquetados con el SHA completo. Se cotejaron con `despliegue.json` del artefacto `evidencia-despliegue` del run citado. El mensaje de publicación de Hosting también identifica el SHA abreviado y el run. La coincidencia entre las cuatro cargas queda acreditada para la ventana observada; las referencias históricas de G5 del 29/11 corresponden a una versión anterior. No se infiere que las correcciones posteriores estén desplegadas.

## 5. FinOps de staging

### 5.1. Gasto medido

Importes en USD, redondeados como en Cloud Billing. Informes filtrados por proyecto, agrupados por servicio y con ahorros excluidos. El 14/12 es un día parcial y los datos pueden actualizarse con posterioridad al corte.

| Servicio | Noviembre (1–30) | Diciembre (1–14) | Total |
|---|---:|---:|---:|
| Cloud SQL | 13,50 | 18,82 | 32,32 |
| Cloud Run | 0,05 | 0,04 | 0,09 |
| Artifact Registry | 0,00 | 0,02 | 0,02 |
| Vertex AI | 0,04 | 0,00 | 0,04 |
| Compute Engine | 0,00 | 0,00 | 0,00 |
| **Total costo por uso** | **13,59** | **18,88** | **32,47** |

Cloud SQL concentra el 99,54 % del total observado. Los primeros costos aparecen el 21/11, de modo que no corresponde extrapolar el total de noviembre como si fuera un mes operativo completo. Los valores cero están sujetos al redondeo del informe.

### 5.2. Ahorros y créditos aplicados

Se compararon las vistas sin ahorros y con el filtro de créditos promocionales seleccionado según el procedimiento manual. La captura del resultado indica «Ahorros (1 de 2)» y agrupa importes bajo «Otros ahorros»; la atribución promocional se basa en la selección realizada durante el relevamiento, no en un detalle de cada crédito individual.

| Concepto | Noviembre | Diciembre (1–14) | Total observado |
|---|---:|---:|---:|
| Costo por uso | 13,59 | 18,88 | 32,47 |
| Ahorro atribuido a créditos promocionales | -13,55 | -18,85 | -32,40 |
| Subtotal después del filtro promocional | 0,04 | 0,03 | 0,07 |
| Cobertura promocional estimada | 99,71 % | 99,84 % | 99,78 % |

La vista de diciembre con todos los ahorros habilitados presenta USD 0,00 netos. No se verificó una vista equivalente de noviembre con todos los ahorros; USD 0,04 es un subtotal con un filtro específico, no el cargo definitivo de ese mes. Los créditos aplicados no acreditan el saldo disponible ni la fecha de expiración de la cuenta.

### 5.3. Presupuesto y costo recurrente

Se verificó un presupuesto de USD 50 por mes calendario, aplicable a staging, con `EXCLUDE_ALL_CREDITS`. Umbrales: USD 40 real, USD 50 real y USD 50 proyectado. El presupuesto notifica; no impide automáticamente incurrir en gastos.

| Referencia | Importe mensual | Naturaleza |
|---|---:|---|
| Ritmo diario observado (~USD 1,44) × 30 días | 43,20 | Estimación lineal |
| Ritmo diario observado × 31 días | 44,64 | Estimación lineal |
| Calculadora GCP del 07/12 | 43,65 | Estimación previa de arquitectura candidata |
| Estimación adoptada en el borrador de acuerdo | 45,00 | Referencia de planificación |
| Proyección de Billing para diciembre | 48,24 | Pronóstico al 14/12, sin ahorros |
| Presupuesto vigente de staging | 50,00 | Umbral de seguimiento |

El pronóstico sin ahorros equivale al 96,48 % de la referencia presupuestaria, con diferencia nominal de USD 1,76. No equivale necesariamente al cálculo exacto del presupuesto ni asegura el cierre del mes por debajo de su umbral. Los costos futuros dependerán de tier, disponibilidad, almacenamiento, backups, escalado, tráfico, precios y descuentos elegibles. La evidencia respalda un orden de magnitud de USD 43–50 mensuales para una topología comparable, no una garantía de costo productivo.

### 5.4. Límites de acceso

La consola muestra acceso limitado a los datos de facturación del proyecto de staging. No se obtuvo saldo, vencimiento ni alcance exacto del crédito de su cuenta. Tampoco se comprobó la configuración de Billing Export a nivel de cuenta: cero datasets visibles en staging no descartan un destino en otro proyecto. No se alteraron permisos ni se habilitaron exportaciones.

## 6. Cuenta destinada a producción

Se verificó en consola una cuenta de facturación directa, distinta de staging, en modalidad Free Trial. El proyecto productivo figura vinculado a esa cuenta. Se observó otro proyecto asociado; no se inventariaron sus recursos ni su consumo. Se omiten el identificador de cuenta, los datos de sus administradores y el identificador productivo en esta versión destinada al repositorio público.

| Dato | Evidencia al 14/12/2026 |
|---|---|
| Crédito | Bienvenida, disponible |
| Original / restante | USD 300,00 / USD 300,00 (100 %) |
| Inicio | 11/12/2026 |
| Vencimiento indicado en consola | 12/03/2027 |
| Tiempo restante informado | 88 días |
| Tipo / alcance | Un solo uso; servicios/SKU elegibles según condiciones Free Trial |
| Aplicación | Precios netos |
| Proyectos vinculados | 2, uno destinado a producción de La Federala |

Los créditos pertenecen a la cuenta y no están reservados exclusivamente para La Federala. La elegibilidad exacta de cada SKU y el consumo del otro proyecto no fueron verificados. El saldo informado no demuestra ausencia total de actividad ni cargos futuros. No se verificaron configuración técnica, presupuesto ni controles productivos.

### 6.1. Escenarios ilustrativos hasta el vencimiento

Supuestos: 88 días desde el corte, meses equivalentes de 30 días, consumo constante, todos los cargos del escenario elegibles y ausencia de otros consumos. No son pronósticos de facturación.

| Referencia mensual (USD) | Consumo estimado en 88 días | Saldo hipotético al vencimiento |
|---:|---:|---:|
| 43,65 | 128,04 | 171,96 |
| 45,00 | 132,00 | 168,00 |
| 48,24 | 141,50 | 158,50 |
| 50,00 | 146,67 | 153,33 |

En estos escenarios el vencimiento limita el beneficio antes que el importe. No debe confundirse el equivalente de USD 300 / USD 45 = 6,67 meses con la vigencia del crédito. Existe margen teórico para ensayos descartables autorizados, sujeto a costos, elegibilidad y saldo vigente; este informe no autoriza ejecutarlos.

### 6.2. Riesgo de continuidad por Free Trial

**R-415-01 — Interrupción del servicio al vencer o agotarse el crédito sin activar una cuenta de pago.** Impacto potencial: crítico. La documentación oficial de Google Cloud establece que el cierre automático de la prueba deshabilita la facturación y detiene los recursos; una actualización previa permite conservar el crédito elegible no vencido sin extender su vigencia y habilita cargos no cubiertos. Se adopta la fecha específica que informa la consola, no una fecha deducida de la duración genérica del programa.

Mitigación propuesta: antes del go-live, acordar titularidad, responsables económicos y medio de pago; activar la modalidad de pago con autorización expresa, configurar el presupuesto productivo y verificar el estado de la cuenta y los créditos. No se efectuó la actualización. La decisión corresponde al equipo y al titular de la cuenta.

## 7. Diferencias y consideraciones para producción

| Tema | Referencia histórica | Resultado efectivo | Consideración |
|---|---|---|---|
| Release | G5 documentaba despliegue del 29/11 | SHA `bd8b725` del 30/11, coherente en todos los componentes | Registrar versión y compatibilidad de esquema en cada release (#417). |
| Escalado API | Máximo 1, 1 vCPU / 1 GiB | Máximo 1 de revisión y 5 del servicio; restantes valores coinciden | Definir ambos límites y pool de conexiones con carga representativa (T-12). |
| Acceso API | Ingress público y autorización de aplicación | Ingress ALL, comprobación IAM del invocador desactivada | Validar autenticación y rate limiting en la topología productiva (#407). |
| Cloud SQL | Zonal, compartida, 20 GB, backup diario ×7 | Coincide; motor 17.12, eliminación protegida y backup exitoso | Resolver crecimiento con tope, HA, PITR, retención y residencia según C-06/T-12. |
| Storage | Soft Delete 7 días | Coincide, UBLA y prevención de acceso público habilitados | Ajustar retención/CORS a dominio y necesidades productivas. |
| Scheduler, WIF y alertas | Jobs, federación y cinco políticas | Configuración y ejecuciones observadas coinciden | Identidades propias, aprobación independiente, responsables y ensayo de alertas. |
| Costos | Cloud SQL como principal costo fijo, sin medición | 99,54 % del uso medido; rango mensual estimado USD 43–50 | Validar con configuración productiva, no contratar capacidad a largo plazo por anticipado. |
| Billing | Créditos de diciembre sin confirmar | Cuenta productiva separada con USD 300; staging sin acceso al saldo | Gestionar continuidad Free Trial y presupuesto propios. |

## 8. Recomendaciones y decisiones pendientes

Las siguientes acciones son insumos para el equipo, no cambios de backlog ni autorizaciones de ejecución.

| ID | Recomendación | Frente relacionado |
|---|---|---|
| REC-01 | Resolver modalidad de pago, titularidad y continuidad antes del go-live. | C-07, R-415-01 |
| REC-02 | Configurar presupuesto productivo independiente; revisar periódicamente saldo y gasto real, incluido el otro proyecto vinculado. | #418 / FinOps |
| REC-03 | Utilizar créditos para ensayos autorizados y descartables, con control de costos y limpieza. | #419 |
| REC-04 | Evaluar `db-g1-small` como candidato, sin aprobar aún el tier; medir carga, latencia, memoria y conexiones. | T-12 |
| REC-05 | Definir límites de escalado de servicio/revisión y conectividad PostgreSQL antes de promover tráfico. | T-12, #416 |
| REC-06 | Resolver RPO/RTO, HA, PITR, retención y ubicación de backups; ensayar restauración completa. | C-06, #419 |
| REC-07 | Mantener proyecto, secretos, identidades, red, base, bucket y WIF independientes; trazabilidad por SHA/digest y aprobación independiente. | #417, #418 |
| REC-08 | Verificar mínimo privilegio y entrega de notificaciones; validar seguridad efectiva de API/Hosting. | #407, #409, #418 |

## 9. Criterios de aceptación y propuesta de cierre

| Criterio interno | Estado | Evidencia / salvedad |
|---|---|---|
| CA-01 Facturación vinculada | Satisfecho | Asociación de staging y facturación habilitada; cuenta productiva separada. |
| CA-02 Saldo y vencimiento de créditos | Parcial | Producción verificada; staging no accesible por permisos. |
| CA-03 Costo por servicio y período | Satisfecho | Informes noviembre y diciembre al corte, con desglose de ahorros según §5. |
| CA-04 Presupuesto activo | Satisfecho | USD 50 y umbrales de staging. |
| CA-05 Configuración efectiva | Satisfecho | Inventario, recursos y métricas observadas. |
| CA-06 SHA, digest y revisión | Satisfecho | Coincidencia GCP / Artifact Registry / Actions. |
| CA-07 Hosting | Satisfecho | Release activa y versión identificadas. |
| CA-08 Comparación | Satisfecho | Matriz de diferencias y antecedentes. |
| CA-09 Conclusiones productivas | Satisfecho | Recomendaciones y riesgo de Free Trial. |

Se propone cerrar #415 una vez revisado e integrado este informe, **si el equipo acepta expresamente la salvedad del CA-02**. Si el equipo exige verificar los créditos de staging, solicitar al titular una evidencia sanitizada de saldo y vencimiento, sin requerir ampliación de permisos. La exportación de Billing, el costo neto definitivo de noviembre y los recursos del segundo proyecto son limitaciones complementarias. La auditoría no certifica disponibilidad, desempeño, recuperación, cumplimiento de SLA ni preparación de producción. No implica cerrar otras issues.

## 10. Evidencia y reproducibilidad

Referencias versionadas y de consulta:

- [Issue #415](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/415). Diagnóstico integral v1.0, A7-005, A7-002 y §10 (documentación compartida del equipo; acceso restringido).
- [Observabilidad y FinOps](g5/observabilidad-finops.md), [Despliegue continuo](g5/despliegue-continuo.md) y [Recuperación](g5/recuperacion.md). Referencias históricas de G5.
- [Workflow de staging](../../.github/workflows/staging-cd.yml) y [ejecución 46484982098](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46484982098), artefacto `evidencia-despliegue`, archivo `despliegue.json` (sujeto a retención de artefactos).
- Informes de auditoría asistida por Codex del 14/12/2026: relevamiento preliminar y auditoría técnica detallada. Evidencia de trabajo conservada fuera del repositorio público.
- Capturas de Cloud Billing del 14/12/2026: informes de staging por servicio, filtros de ahorros para noviembre y diciembre, limitación de acceso de cuenta, crédito y proyectos asociados a la cuenta productiva. Evidencia de trabajo conservada fuera del repositorio público.
- [Google Cloud: oferta de prueba y funciones gratuitas](https://docs.cloud.google.com/free/docs/free-cloud-features?hl=es-419), consultada el 14/12/2026, para el riesgo R-415-01.

Operaciones principales de consulta reportadas: `gcloud projects describe`, `gcloud billing projects describe`, `gh run list`, `gh run view`, lectura de artefactos de Actions, Cloud Run v2 `services.get`/`revisions.get`/`jobs.get`/`executions.get`, Cloud SQL Admin `instances.get`/`backupRuns.list`, Monitoring `timeSeries.list`/`alertPolicies.list`, metadatos de Storage y Scheduler, Artifact Registry `dockerImages.get`/`list`, Firebase Hosting `sites.releases.list` y lecturas de políticas IAM/WIF. Todas con proyecto y ámbito explícitos; selección de campos segura. No se reproducen tokens, URLs de objetos privados, payloads completos ni datos de facturación identificables.

**Fin del informe.**
