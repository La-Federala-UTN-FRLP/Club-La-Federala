# Documentación del sistema

`docs/` es la Knowledge Base viva y versionada del Sistema de Gestión de Información de Lotes del Club de Campo La Federala. Es la única fuente documental activa del repositorio: no crear `knowledge-base/`, `wiki/` ni otra carpeta paralela.

El [README](../README.md) presenta el producto y la navegación inicial. El seguimiento operativo vive en GitHub Projects; no duplicar el backlog dentro de `docs/` salvo que aporte trazabilidad real.

## Organización

- [`domain/`](domain/glosario.md): conceptos, actores, reglas y flujos del negocio.
- [`requirements/`](requirements/requisitos-funcionales.md): requisitos y trazabilidad.
- [`use-cases/`](use-cases/casos-uso-principales.md): casos de uso.
- [`architecture/`](architecture/overview.md): arquitectura actual, riesgos y decisiones.
- [`architecture/adr/`](architecture/adr/001-estructura-documentacion.md): decisiones arquitectónicas importantes.
- [`development/`](development/setup-local.md): puesta en marcha, convenciones, [estrategia de ramas](development/git-flow.md), [CI del backend](development/ci-backend.md), [CI del frontend](development/ci-frontend.md) y [CI de imágenes Docker](development/ci-docker.md).
- [`AI-DECISIONS.md`](../AI-DECISIONS.md): registro obligatorio de usos relevantes de IA que afecten código, arquitectura, seguridad o decisiones técnicas.
- [OpenAPI](../Backend/documents/documentacionApi.yaml): contrato HTTP de la API (78 operaciones `/api` + `GET /health`), verificado por test contra las rutas reales.
- [`architecture/freeze-pre-cloud.md`](architecture/freeze-pre-cloud.md): deprecations, Cloud checkpoint y backlog post-Cloud.
- [`cloud/g4/dataset-demo-staging.md`](cloud/g4/dataset-demo-staging.md): dataset de demostración y QA para staging, con su procedimiento de carga y limpieza (G4).
- [`cloud/g5/observabilidad-finops.md`](cloud/g5/observabilidad-finops.md): observabilidad, alertas, dashboard y presupuesto de staging (G5.3), con su configuración reproducible.
- [`cloud/g5/despliegue-continuo.md`](cloud/g5/despliegue-continuo.md): despliegue continuo de staging con GitHub Actions y Workload Identity Federation (G5.4).
- [`cloud/g5/recuperacion.md`](cloud/g5/recuperacion.md): recuperación de staging (backups, restauración, rollback, runbook) y matriz final de G5 (G5.5).
- [`Documentacion/`](../Documentacion/README.md): documentación histórica; no es la Knowledge Base activa.

## Transición y mantenimiento

Actualizar `docs/` al modificar reglas, endpoints, casos de uso, entidades o decisiones. Evitar duplicar lo evidente en código: documentación mínima, útil, viva y con Git. Conservar `Documentacion/` sin cambios durante la consolidación, salvo decisión explícita.

## Baseline de auditoría 2026

La auditoría interna del 02/09/2026 establece que el producto es un MVP funcional, pero el backend aún no es production-ready ni Cloud-ready. Esta documentación no debe presentar como resueltos los riesgos de seguridad, runtime, calidad u operabilidad hasta que existan cambios revisados y evidencia de validación. Las decisiones posteriores a ese baseline se registran en ADRs, sin reescribir los entregables históricos.
