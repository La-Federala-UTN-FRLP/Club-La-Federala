# Bootstrap del estado remoto de Terraform (producción)

Tareas T2.3 y T2.4-D (issues #314 y #418). Este stack crea **solo** el bucket de Cloud Storage que guardará el estado remoto de Terraform del proyecto productivo `cclf-produccion`. No crea ningún otro recurso, no habilita APIs y no modifica IAM, facturación ni staging.

## Qué administra

| Recurso | Nombre | Ubicación |
|---|---|---|
| `google_storage_bucket.tfstate` | `cclf-produccion-tfstate-915515912600` | `southamerica-east1` |

## Configuración del bucket

| Aspecto | Valor | Motivo |
|---|---|---|
| Clase de almacenamiento | `STANDARD` | El estado se lee y escribe en cada `plan` y `apply`. |
| Acceso | Uniform bucket-level access | Permisos solo por IAM, sin ACL por objeto. |
| Acceso público | `public_access_prevention = "enforced"` | El estado puede contener datos sensibles y nunca debe ser público. |
| Versionado | Habilitado | Cada escritura conserva la versión anterior del estado. |
| Soft delete | 7 días | Permite recuperar un objeto borrado dentro de ese plazo. |
| Cifrado | Administrado por Google | No se declara clave KMS. |
| Etiquetas | `environment=production`, `component=terraform-state`, `managed-by=terraform` | Mismas claves que staging (`environment`, `component`). El valor `production` coincide con el entorno de GitHub Actions. El provider agrega `goog-terraform-provisioned=true`. |

## Protecciones contra borrado

- `force_destroy = false`: Cloud Storage rechaza borrar el bucket mientras tenga objetos.
- `lifecycle.prevent_destroy = true`: Terraform rechaza cualquier plan que destruya o reemplace el bucket. Para quitarlo hay que editar el código, lo que pasa por revisión de Pull Request.
- Versionado y soft delete permiten recuperar versiones anteriores del estado.

`prevent_destroy` no protege si alguien borra el bloque del recurso del código: por eso los cambios a este directorio requieren revisión.

## Decisiones

- **Provider:** `hashicorp/google`, restricción `~> 8.12`. La 8.12.0 es la última versión estable al implementar T2.3 (17/11/2026). Todos los atributos usados figuran en la documentación vigente de `google_storage_bucket`, y los cambios incompatibles de la 8.0.0 no afectan a este recurso. La restricción acepta versiones 8.x posteriores y bloquea 9.x.
- **Terraform:** `>= 1.17.0, < 2.0.0`, validado con Terraform 1.17.3.
- **Backend:** el definitivo es `gcs`, en el mismo bucket y con prefijo `bootstrap`. Como el bucket no podía guardar su propio estado antes de existir, la primera creación se hizo con backend local y después el estado se migra (ver abajo).
- **Solo producción:** una validación de `project_id` rechaza cualquier proyecto distinto de `cclf-produccion`.
- **Sin módulos:** es un único recurso.
- **Autenticación:** Application Default Credentials. El código no tiene credenciales ni claves de cuentas de servicio.

## Requisitos previos

1. Terraform `>= 1.17.0`.
2. ADC configuradas con una identidad autorizada: `gcloud auth application-default login`.
3. Permisos de esa identidad en `cclf-produccion`, que este stack no otorga:
   - para crear o modificar el bucket: administrar buckets (por ejemplo, `roles/storage.admin`);
   - para usar el backend `gcs`: leer, escribir y borrar objetos del bucket de estado. Borrar hace falta para liberar el bloqueo.
4. La API de Cloud Storage (`storage.googleapis.com`) habilitada en el proyecto. Este stack no la habilita.

## 1. Creación inicial del bucket (T2.3, con backend local)

Se hace una sola vez. El bucket ya fue creado con este procedimiento. Queda documentado por si hubiera que reconstruirlo en un proyecto vacío.

Como el bucket no puede guardar su propio estado antes de existir, el primer `apply` se hace con backend local:

1. En `versions.tf`, usar temporalmente `backend "local" {}` en lugar del bloque `backend "gcs"`.
2. Ejecutar:

   ```bash
   cd infra/terraform/bootstrap
   cp terraform.tfvars.example terraform.tfvars   # revisar los valores

   terraform init
   terraform fmt -check
   terraform validate
   terraform plan -out=bootstrap.tfplan
   # Revisar el plan: debe crear un único google_storage_bucket.
   terraform apply bootstrap.tfplan
   ```

3. Versionar `.terraform.lock.hcl`. Para que sirva en Windows, Linux (CI) y macOS:

   ```bash
   terraform providers lock -platform=windows_amd64 -platform=linux_amd64 -platform=darwin_arm64
   ```

Hasta migrar, el `terraform.tfstate` local es la única fuente de verdad del bootstrap: no borrarlo ni versionarlo.

## 2. Migración del estado local a GCS (T2.4-D)

Se hace una sola vez, en la computadora que tiene el `terraform.tfstate` local, después de incorporar el bloque `backend "gcs"` de `versions.tf`:

```bash
cd infra/terraform/bootstrap
terraform init -migrate-state
# Terraform detecta el cambio de backend y pregunta si copia el estado existente: responder "yes".
terraform plan
# Debe informar "No changes". Si propone cambios, detenerse y revisar antes de seguir.
```

Después de verificar el plan sin cambios:

- Borrar el `terraform.tfstate` local, el `terraform.tfstate.backup` y los planes guardados (`*.tfplan`). Ya no son la fuente de verdad, y un plan guardado contra el backend local no debe aplicarse.
- Hasta ese momento, guardar esos archivos en un lugar seguro acordado por el equipo, nunca en el repositorio ni en canales compartidos.

## Estados independientes en el mismo bucket

El backend `gcs` guarda cada estado en `<prefix>/<workspace>.tfstate`. Con el workspace `default`:

| Configuración raíz | `prefix` | Objeto de estado |
|---|---|---|
| Bootstrap (este directorio) | `bootstrap` | `bootstrap/default.tfstate` |
| Production (`infra/terraform/environments/prod`) | `production` | `production/default.tfstate` |

Cada configuración tiene su propio estado y su propio bloqueo (`<prefix>/default.tflock`): un `plan` o `apply` de production no lee, bloquea ni modifica el estado del bootstrap, y al revés. Cada stack declara su prefijo en su propio bloque `backend "gcs"`. Nunca hay que reutilizar el prefijo de otro stack.

**Los prefijos no aíslan permisos.** Separan los estados y los bloqueos, pero los permisos IAM se otorgan sobre el bucket completo. Una identidad que puede leer o escribir objetos del bucket puede leer o modificar los dos estados, cualquiera sea el stack que ejecute. Si hiciera falta separar el acceso (por ejemplo, que el CD de producción no pueda tocar el estado del bootstrap), habría que usar condiciones de IAM sobre el nombre del objeto o buckets distintos. Hoy no está implementado.

El bloqueo impide operaciones simultáneas sobre el mismo estado. Si una operación se interrumpe y el bloqueo queda tomado, usar `terraform force-unlock <ID>` solo después de confirmar que nadie más está ejecutando Terraform.

## Inicializar el bootstrap desde otra computadora

Una vez completada la migración:

```bash
git clone <repositorio> && cd <repositorio>/infra/terraform/bootstrap
gcloud auth application-default login
cp terraform.tfvars.example terraform.tfvars   # revisar los valores
terraform init      # usa el backend gcs de versions.tf y las versiones de .terraform.lock.hcl
terraform plan      # debe informar "No changes"
```

No hace falta copiar ningún archivo de estado entre computadoras: el estado se lee del bucket. Si `terraform init` pide migrar o copiar un estado, detenerse: indica que hay un `terraform.tfstate` local o un `.terraform/` de otra configuración en ese directorio.

## Credenciales y archivos sensibles

- El estado puede contener datos sensibles. No versionarlo, no descargarlo del bucket a mano y no compartirlo. Git ya ignora `*.tfstate`, `*.tfstate.*`, `*.tfplan`, `*.tfvars` y `.terraform/`.
- `.terraform.lock.hcl` y `terraform.tfvars.example` sí se versionan.
- La autenticación usa ADC. No crear ni guardar claves JSON de cuentas de servicio, y no agregar credenciales al código ni a `terraform.tfvars`.
- El acceso al estado depende de quién puede leer objetos del bucket. Cualquier persona con ese permiso puede leer el estado.

### Autenticación ADC aislada por proyecto

Las ADC se guardan en un único archivo por usuario, dentro del directorio de configuración de gcloud. Ese archivo lo comparten todas las configuraciones de `gcloud config configurations`. Si alguien administra varios proyectos en la misma computadora (por ejemplo, staging y producción), un `gcloud auth application-default login` para otro proyecto reemplaza las credenciales que usa Terraform aquí.

Para aislarlas, usar un directorio de configuración propio para producción, fuera del repositorio, y apuntar Terraform al archivo de ADC de ese directorio. Las variables valen solo para la terminal donde se definen.

PowerShell:

```powershell
$env:CLOUDSDK_CONFIG = "$HOME\.gcloud-cclf-produccion"
gcloud auth application-default login
gcloud auth application-default set-quota-project cclf-produccion
$env:GOOGLE_APPLICATION_CREDENTIALS = "$env:CLOUDSDK_CONFIG\application_default_credentials.json"
```

Bash:

```bash
export CLOUDSDK_CONFIG="$HOME/.gcloud-cclf-produccion"
gcloud auth application-default login
gcloud auth application-default set-quota-project cclf-produccion
export GOOGLE_APPLICATION_CREDENTIALS="$CLOUDSDK_CONFIG/application_default_credentials.json"
```

- Ese archivo contiene un token de actualización de la cuenta personal: no copiarlo, no compartirlo y no guardarlo dentro del repositorio.
- `GOOGLE_CREDENTIALS`, `GOOGLE_CLOUD_KEYFILE_JSON` y `GCLOUD_KEYFILE_JSON` tienen prioridad sobre las ADC en el provider. Verificar que no estén definidas.
- Con `CLOUDSDK_CONFIG` definido, los comandos `gcloud` de esa terminal usan la configuración aislada. Para usarlos hace falta además `gcloud auth login`.
- Para cerrar la sesión: `gcloud auth application-default revoke`, con el mismo `CLOUDSDK_CONFIG`.

## Limitaciones

- No hay regla de ciclo de vida para versiones no actuales: el estado pesa pocos KB y el costo es despreciable. Se puede agregar más adelante si hace falta.
- El acceso al bucket depende de IAM a nivel de proyecto. Restringirlo a identidades concretas queda fuera de este stack.
- Si se borrara este stack con el bucket, su propio estado se perdería con él. Por eso `prevent_destroy` y la revisión de cambios en este directorio son obligatorios.
