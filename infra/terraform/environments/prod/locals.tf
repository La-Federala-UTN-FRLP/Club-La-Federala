locals {
  # Mismas claves que staging y el bootstrap. Es la etiqueta de los recursos, no el
  # environment de GitHub Actions (local.github.environment).
  labels = {
    environment = "production"
    managed-by  = "terraform"
  }

  # APIs que necesitan los recursos de este stack (justificación en README.md).
  services = toset([
    "artifactregistry.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "cloudscheduler.googleapis.com",
    "compute.googleapis.com",
    "firebase.googleapis.com",
    "firebasehosting.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "monitoring.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "servicenetworking.googleapis.com",
    "sqladmin.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])

  # Secretos de la aplicación y las identidades que pueden leerlos. Solo se
  # crean los contenedores: los valores se cargan fuera de Terraform.
  # jwt-secret queda sin consumidores: el backend usa sesiones en PostgreSQL y ya no lee
  # JWT_SECRET. Se conserva el contenedor (y su versión) hasta decidir su baja.
  secret_accessors = {
    "database-url-app"     = ["federala-prod-web", "federala-prod-expirations"]
    "database-url-migrate" = ["federala-prod-migrate"]
    "jwt-secret"           = []
  }

  # Un vínculo IAM por par secreto/identidad, con clave estable "secreto/cuenta".
  secret_accessor_bindings = merge([
    for secret, accounts in local.secret_accessors : {
      for account in accounts : "${secret}/${account}" => {
        secret  = secret
        account = account
      }
    }
  ]...)

  # Contexto único autorizado a obtener credenciales de producción desde GitHub.
  # Los IDs numéricos no cambian si se renombra la organización o el repositorio.
  github = {
    repository_owner_id = "330195578"
    repository_id       = "967754173"
    workflow_ref        = "La-Federala-UTN-FRLP/Club-La-Federala/.github/workflows/production-cd.yml@refs/heads/main"
    ref                 = "refs/heads/main"
    event_name          = "workflow_dispatch"
    # Environment exclusivo del despliegue en GCP (PR #453), separado del que usan otras integraciones.
    environment = "produccion-gcp"
  }

  # Número del proyecto cclf-produccion. Lo usa el agente de Cloud Scheduler.
  project_number = "915515912600"

  # Digests iniciales. Vacío: el recurso no se crea y no se despliega ninguna imagen.
  # El primer digest real se escribe aquí y se commitea. Terraform ignora la imagen
  # después de crearla: GitHub Actions actualiza los digests sin pelearse con este stack.
  migrate_image = "southamerica-east1-docker.pkg.dev/cclf-produccion/federala-backend/migrate@sha256:1cd0eeb7796c55012187b0d16e1e1fa3e9f8d19e850ace5fa4eaff287c3eb973"
  api_image     = "southamerica-east1-docker.pkg.dev/cclf-produccion/federala-backend/api@sha256:a82b255683627fb27333ee6169af00589ac2952fe4094c3f8ae8ebb838aaeae2"
  # Origen del frontend productivo: sitio de Firebase Hosting cclf-produccion. Es el único
  # origen CORS de la API (FRONTEND_URL) y del bucket de documentos. Solo web.app:
  # el dominio firebaseapp.com del mismo sitio no queda habilitado.
  frontend_origin = "https://cclf-produccion.web.app"

  # Una identidad por proceso. Los permisos se otorgan sobre cada recurso cuando
  # existe; la matriz completa está en README.md.
  service_accounts = {
    "federala-prod-web" = {
      display_name = "Federala prod - API web"
      description  = "Identidad de ejecución del servicio Cloud Run de la API de producción."
    }
    "federala-prod-migrate" = {
      display_name = "Federala prod - Migraciones"
      description  = "Identidad del Job de Cloud Run que aplica las migraciones de base de datos (prisma migrate deploy) en producción."
    }
    "federala-prod-expirations" = {
      display_name = "Federala prod - Vencimientos"
      description  = "Identidad del Job de Cloud Run que procesa los vencimientos diarios de reservas y promociones en producción."
    }
    "federala-prod-scheduler" = {
      display_name = "Federala prod - Scheduler"
      description  = "Identidad con la que Cloud Scheduler invoca el Job de vencimientos de producción."
    }
    "federala-prod-deployer" = {
      display_name = "Federala prod - Deployer"
      description  = "Identidad del despliegue continuo de producción desde GitHub Actions, mediante Workload Identity Federation."
    }
    # Sin roles permanentes: solo recibe acceso temporal a secretos durante el
    # procedimiento de infra/postgres/README.md.
    "federala-prod-pg-bootstrap" = {
      display_name = "Federala prod - Bootstrap PostgreSQL"
      description  = "Identidad del Cloud Run Job temporal que inicializa y verifica los roles de PostgreSQL de producción."
    }
    # Sin roles permanentes ni acceso a secretos: no figura en secret_accessors ni en
    # deployer_act_as. Solo recibe acceso temporal a database-url-app durante el
    # procedimiento de docs/cloud/inicializacion-administrador.md. El Job no lo crea Terraform.
    "federala-prod-admin-bootstrap" = {
      display_name = "Federala prod - Bootstrap administrador"
      description  = "Identidad del Cloud Run Job temporal que inicializa el primer administrador de la aplicación en producción."
    }
  }
}
