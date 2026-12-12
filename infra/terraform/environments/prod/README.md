# Stack de producción: red privada y cuentas de servicio (T3-T4)

Tareas T3-T4 (issues #314 y #418). Configuración raíz del entorno productivo en el proyecto `cclf-produccion`, región `southamerica-east1`. En esta etapa administra las APIs necesarias, la red privada, Private Service Access para Cloud SQL y las cuentas de servicio productivas.

**No crea** Cloud SQL, Cloud Run, Jobs, Scheduler, buckets de aplicación, Secret Manager, Artifact Registry, Firebase, Workload Identity Federation ni permisos IAM. Tampoco habilita Vertex AI. Esos recursos llegan en etapas posteriores y se agregarán a este mismo stack.

## Diferencia con el bootstrap

| | Bootstrap (`infra/terraform/bootstrap`) | Producción (`infra/terraform/environments/prod`) |
|---|---|---|
| Administra | Solo el bucket del estado remoto | La infraestructura productiva |
| Estado | `bootstrap/default.tfstate` | `production/default.tfstate` |
| Frecuencia de cambios | Casi nunca | En cada etapa de infraestructura |

Los dos stacks tienen estados y bloqueos separados en el mismo bucket. Un `apply` de producción no puede modificar el bucket del estado, y el bootstrap no conoce los recursos de producción. Los prefijos no separan permisos: ver [el README del bootstrap](../../bootstrap/README.md#estados-independientes-en-el-mismo-bucket).

## Qué administra

| Recurso | Nombre | Para qué |
|---|---|---|
| `google_project_service.apis` (4) | Ver [APIs](#apis) | Habilitar las APIs que usan estos recursos |
| `google_compute_network.vpc` | `federala-prod-vpc` | VPC propia, en modo personalizado, con enrutamiento regional |
| `google_compute_subnetwork.subnet` | `federala-prod-subnet` | Subred de `10.50.0.0/24` con Private Google Access, para el Direct VPC egress de Cloud Run |
| `google_compute_global_address.psa_range` | `federala-prod-psa-range` | Rango interno `10.60.0.0/16` reservado para Private Service Access |
| `google_service_networking_connection.psa` | Peering con `servicenetworking.googleapis.com` | Conexión privada que usará Cloud SQL con IP privada |
| `google_service_account.workload` (5) | `federala-prod-*` | Identidades de cada proceso |

Total del primer plan: **13 recursos a crear** (4 + 1 + 1 + 1 + 1 + 5).

## APIs

| API | Por qué es necesaria en este bloque |
|---|---|
| `compute.googleapis.com` | La VPC, la subred y el rango global reservado son recursos de Compute Engine. Cloud SQL con IP privada y Direct VPC egress también la requieren. |
| `servicenetworking.googleapis.com` | Crea la conexión de Private Service Access. Sin ella, Cloud SQL falla con `SERVICE_NETWORKING_NOT_ENABLED`. |
| `iam.googleapis.com` | Crea las cuentas de servicio. |
| `cloudresourcemanager.googleapis.com` | `google_service_networking_connection` consulta Resource Manager para obtener el número de proyecto. Lo exige el código del provider: Service Networking identifica la red por número de proyecto. |

Se configuran con `disable_on_destroy = false`: quitar una API del código o destruir el stack no la deshabilita. Este stack no deshabilita APIs existentes.

**APIs ya habilitadas.** Si una API ya estaba habilitada, el primer `apply` la verifica y la incorpora al estado sin cambios, así que no hace falta `terraform import`. Si se prefiriera importarla explícitamente, el ID es `cclf-produccion/<api>`, por ejemplo con un bloque `import` revisado en un PR.

**Requisito que este stack no administra.** `google_project_service` usa la Service Usage API (`serviceusage.googleapis.com`), que tiene que estar habilitada antes. Viene habilitada por defecto en los proyectos nuevos. Administrarla desde aquí sería circular.

Quedan fuera de este bloque, porque ningún recurso de T3-T4 las usa: `sqladmin`, `run`, `cloudscheduler`, `secretmanager`, `artifactregistry` y `aiplatform` (Vertex AI). Cada etapa agregará las suyas a `local.services`.

## Decisiones de red y direccionamiento

- **VPC personalizada** (`auto_create_subnetworks = false`): solo existen las subredes declaradas. `routing_mode = REGIONAL`, porque todo vive en `southamerica-east1`.
- **Subred `10.50.0.0/24`** (256 direcciones). Direct VPC egress exige un /26 o mayor. Los servicios consumen dos IP por instancia en régimen y reservan bloques de 16, y cada tarea de un Job usa una IP. Un /24 deja margen para la API y los Jobs sin acercarse al límite. `subnet_cidr` solo acepta el valor acordado.
- **Private Google Access** habilitado: los procesos sin IP pública llegan a las APIs de Google (Storage, Secret Manager, Logging) por la red interna, sin Cloud NAT. No tiene costo.
- **Private Service Access `10.60.0.0/16`.** Cloud SQL exige un /24 libre por región o tipo de base, y el rango es compartido con otros servicios gestionados que usen PSA. Un /16 evita tener que ampliarlo después y no se superpone con la subred. `psa_cidr` solo acepta el valor acordado.
- **Sin superposición con staging:** las VPC de staging y de producción no están conectadas. Si algún día se conectaran, habría que revisar los rangos.
- **Lo que no se crea:** Cloud NAT, Cloud Router, VPC Access Connector, balanceadores, IP públicas ni reglas de firewall. Una VPC nueva tiene las reglas implícitas: rechaza todo el ingreso y permite toda la salida. Eso alcanza para que Cloud Run llegue a Cloud SQL por IP privada. Con `private-ranges-only`, como en staging, el tráfico a Internet sale directo desde Cloud Run, sin NAT.
- **Ruta por defecto:** se conserva la ruta `0.0.0.0/0` que crea la VPC (`delete_default_routes_on_create` queda en `false`). Private Google Access la necesita.
- **Red `default`:** al habilitar la API de Compute, Google puede crear la red `default` con sus reglas de firewall. Este stack no la administra ni la borra. Su eliminación, si se decide, es una tarea aparte.

## Dependencias entre recursos

| Recurso | Depende de | Cómo |
|---|---|---|
| `google_compute_network.vpc` | `google_project_service.apis` | `depends_on`: Terraform no puede inferir que la red necesita la API de Compute |
| `google_compute_subnetwork.subnet` | `google_compute_network.vpc` | Referencia (`network = …vpc.id`) |
| `google_compute_global_address.psa_range` | `google_compute_network.vpc` | Referencia (`network = …vpc.id`) |
| `google_service_networking_connection.psa` | VPC y rango reservado | Referencias (`network`, `reserved_peering_ranges`). Service Networking y Resource Manager quedan habilitadas antes por la dependencia transitiva a través de la red |
| `google_service_account.workload` | `google_project_service.apis` | `depends_on`: Terraform no puede inferir que las cuentas necesitan la API de IAM |

Solo hay dos `depends_on`, ambos hacia las APIs. Todo lo demás se ordena por referencias.

## Cuentas de servicio

Siguen el mismo criterio que staging: una identidad por proceso, sin claves JSON.

| Cuenta | Proceso | Permisos previstos (etapas posteriores) |
|---|---|---|
| `federala-prod-web` | Servicio Cloud Run de la API | Cloud SQL, bucket de archivos, secretos de la API y Vertex AI si se habilita |
| `federala-prod-migrate` | Job de migraciones (`prisma migrate deploy`) | Cloud SQL y los secretos de conexión |
| `federala-prod-expirations` | Job de vencimientos diarios | Cloud SQL y los secretos de conexión |
| `federala-prod-scheduler` | Cloud Scheduler | Invocar solo el Job de vencimientos. Sin acceso a datos |
| `federala-prod-deployer` | GitHub Actions mediante WIF | Publicar imágenes, desplegar la API y los Jobs, y actuar como las identidades de ejecución |

En esta etapa las cuentas **no reciben ningún rol**. No hay claves, no se toca IAM de personas y no se implementa WIF. Cada permiso se otorgará con el recurso al que se refiere, siempre con alcance mínimo y nunca Owner, Editor ni roles administrativos amplios.

## Requisitos previos

1. Terraform `>= 1.17.0` y ADC aisladas para este proyecto (ver [el README del bootstrap](../../bootstrap/README.md#autenticación-adc-aislada-por-proyecto)).
2. El bucket de estado creado por el bootstrap.
3. Permisos de la identidad que ejecuta Terraform, que este stack no otorga:
   - leer, escribir y borrar objetos del bucket de estado;
   - habilitar servicios (`serviceusage.services.enable`);
   - administrar redes y rangos reservados, y agregar el peering de Service Networking (por ejemplo, `roles/compute.networkAdmin`);
   - crear cuentas de servicio (por ejemplo, `roles/iam.serviceAccountAdmin`).

## Procedimiento previsto

> Esta entrega solo incluye el código. Ninguno de estos comandos se ejecutó.

```bash
cd infra/terraform/environments/prod
cp terraform.tfvars.example terraform.tfvars   # revisar los valores

terraform init          # backend gcs, prefijo production
terraform fmt -check
terraform validate
terraform plan -out=prod.tfplan
```

Antes de aplicar, revisar el plan:

- Debe proponer **13 recursos a crear, 0 a modificar y 0 a destruir**.
- No debe tocar el bucket de estado.
- No debe proponer ningún IAM binding.
- No debe proponer la red `default`.

Después de revisarlo:

```bash
terraform apply prod.tfplan
rm prod.tfplan    # el plan guardado ya no sirve después del apply
```

Después del primer `init`, versionar `.terraform.lock.hcl`, que debe resolver `hashicorp/google 8.12.0` como el bootstrap. Para que funcione en Windows, Linux (CI) y macOS:

```bash
terraform providers lock -platform=windows_amd64 -platform=linux_amd64 -platform=darwin_arm64
```

**Si el `apply` termina parcialmente.** Los recursos ya creados quedan registrados en el estado y los demás no. Nunca hay que reaplicar el plan guardado. Antes de reintentar:

1. Revisar el error y qué se creó, con `terraform state list`.
2. Generar un plan nuevo (`terraform plan -out=prod.tfplan`). Debe proponer solo los recursos que faltan, sin modificaciones ni destrucciones inesperadas.
3. Aplicar ese plan nuevo.

Un caso conocido es un error de permisos en `google_service_networking_connection` justo después de habilitar la API, por la propagación del agente de Service Networking. Se resuelve esperando unos minutos y siguiendo los mismos pasos.

## Costos esperados

Este bloque no tiene costo directo: las APIs, la VPC, la subred, el rango reservado, el peering, Private Google Access y las cuentas de servicio no se facturan por sí mismos. Los costos aparecen cuando haya cómputo o tráfico: Cloud SQL, Cloud Run y el tráfico de red. No se habilitan los flow logs de la subred, que sí generan costo de Logging.

## Riesgos y limitaciones

- **Borrar la conexión PSA:** una vez que exista Cloud SQL, no se podrá borrar mientras alguna instancia la use, y Cloud SQL retiene recursos para permitir restaurar instancias borradas. Eso también impide borrar la VPC. Se deja `deletion_policy` por defecto: es una protección.
- **Sin `prevent_destroy` en la red:** este bloque no lo pide. Conviene evaluarlo cuando exista Cloud SQL.
- **Cambios destructivos:** cambiar el nombre de la VPC o de la subred, o el CIDR del rango PSA, recrea el recurso. Los rangos deben considerarse fijos una vez aplicados.
- **Cuenta de servicio predeterminada de Compute Engine:** habilitar la API de Compute crea `915515912600-compute@developer.gserviceaccount.com`. Según la configuración del proyecto, puede recibir el rol Editor automáticamente. Este stack no la usa ni la modifica. Revisar sus permisos es una tarea de hardening aparte.
- **Validación pendiente:** `terraform validate` y `terraform plan` no se ejecutaron en esta entrega. Solo se verificó el formato.
