-- Inicialización de roles y privilegios de PostgreSQL de producción (base federala_production).
--
-- Lo ejecuta el Cloud Run Job temporal descrito en infra/postgres/README.md, conectado como un
-- usuario con CREATEROLE y con los privilegios del dueño de la base (en Cloud SQL: postgres,
-- miembro de cloudsqlsuperuser, sin SUPERUSER).
--
-- Es idempotente y seguro ante reejecuciones:
--   - crea federala_migrate y federala_app solo si no existen, sin contraseña;
--   - nunca cambia contraseñas, propietarios ni límites de conexión de roles existentes;
--   - aborta si alguno de los dos roles tiene atributos o membresías administrativas;
--   - deja los privilegios de la base, del esquema y de los objetos en el estado declarado aquí.
--
-- Se vuelve a ejecutar después de la primera migración de Prisma para quitarle a federala_app
-- los privilegios sobre _prisma_migrations, que los privilegios por defecto le otorgan al crearse.
--
-- Requiere PostgreSQL 16 o posterior (GRANT ... WITH INHERIT FALSE, SET TRUE).
-- Variable opcional de psql: migrate_can_create_schema (otorga CREATE sobre la base a
-- federala_migrate; solo si el ensayo demuestra que Prisma la necesita).

\set ON_ERROR_STOP on

SET lock_timeout = '10s';
SET statement_timeout = '120s';
SET search_path = pg_catalog;

BEGIN;

-- 1. Precondiciones: base, versión y privilegios de quien ejecuta.
DO $$
DECLARE
  dueno_base oid;
BEGIN
  IF current_setting('server_version_num')::int < 160000 THEN
    RAISE EXCEPTION 'Se requiere PostgreSQL 16 o posterior (versión actual: %)', current_setting('server_version');
  END IF;
  IF current_database() <> 'federala_production' THEN
    RAISE EXCEPTION 'Base inesperada: %. Este script solo administra federala_production', current_database();
  END IF;
  IF NOT (SELECT rolcreaterole FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'El usuario % no tiene CREATEROLE', current_user;
  END IF;
  SELECT datdba INTO dueno_base FROM pg_database WHERE datname = current_database();
  IF NOT pg_has_role(current_user, dueno_base, 'USAGE') THEN
    RAISE EXCEPTION 'El usuario % no tiene los privilegios del dueño de la base (%)', current_user, pg_get_userbyid(dueno_base);
  END IF;
  IF to_regnamespace('public') IS NULL THEN
    RAISE EXCEPTION 'No existe el esquema public';
  END IF;
END
$$;

-- 2. Roles. Se crean sin contraseña: no pueden iniciar sesión hasta que el procedimiento de
--    credenciales la configure (modo set-passwords del Job). Si ya existen, no se tocan.
--    Límites de conexión: federala_app 30 (5 por instancia del backend más el Job de
--    vencimientos), federala_migrate 3. Ajustarlos es una decisión explícita fuera del script.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('federala_migrate', 3), ('federala_app', 30)) AS t (rol, limite) LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r.rol) THEN
      RAISE NOTICE 'El rol % ya existe: no se modifican su contraseña ni su límite de conexiones', r.rol;
    ELSE
      EXECUTE format('CREATE ROLE %I WITH LOGIN NOINHERIT NOCREATEDB NOCREATEROLE CONNECTION LIMIT %s', r.rol, r.limite);
      RAISE NOTICE 'Rol % creado sin contraseña (límite de % conexiones)', r.rol, r.limite;
    END IF;
  END LOOP;
END
$$;

-- 3. Ninguno de los dos roles puede tener atributos ni membresías administrativas. Si los tiene
--    (por ejemplo, porque se creó por la API de Cloud SQL y recibió cloudsqlsuperuser), el script
--    aborta: corregirlo requiere una decisión explícita.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT oid, rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolcanlogin
    FROM pg_roles
    WHERE rolname IN ('federala_migrate', 'federala_app')
  LOOP
    IF r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls THEN
      RAISE EXCEPTION 'El rol % tiene atributos administrativos', r.rolname;
    END IF;
    IF NOT r.rolcanlogin THEN
      RAISE EXCEPTION 'El rol % no tiene LOGIN', r.rolname;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid) THEN
      RAISE EXCEPTION 'El rol % es miembro de otro rol (por ejemplo, cloudsqlsuperuser)', r.rolname;
    END IF;
  END LOOP;
END
$$;

-- 4. Base: solo los dos roles pueden conectarse. PUBLIC pierde CONNECT y TEMPORARY, que
--    PostgreSQL otorga por defecto. Ninguno de los dos roles crea tablas temporales.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO federala_migrate, federala_app', current_database());
  EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM federala_app', current_database());
  EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM federala_migrate', current_database());
END
$$;

\if :{?migrate_can_create_schema}
DO $$
BEGIN
  EXECUTE format('GRANT CREATE ON DATABASE %I TO federala_migrate', current_database());
  RAISE NOTICE 'federala_migrate puede crear esquemas (migrate_can_create_schema)';
END
$$;
\else
DO $$
BEGIN
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM federala_migrate', current_database());
END
$$;
\endif

-- 5. Esquema public. Desde PostgreSQL 15, PUBLIC ya no puede crear objetos en public, pero
--    conserva USAGE: se quita todo y se otorga solo lo necesario.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO federala_migrate;
GRANT USAGE ON SCHEMA public TO federala_app;
REVOKE CREATE ON SCHEMA public FROM federala_app;

-- 6. Objetos de federala_migrate. Solo el dueño puede otorgar privilegios sobre sus tablas y
--    fijar sus privilegios por defecto, así que este bloque corre con su identidad mediante una
--    membresía temporal (SET sin INHERIT) que se revoca antes de confirmar la transacción.
GRANT federala_migrate TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE federala_migrate;

-- Objetos futuros: las tablas y secuencias que creen las migraciones quedan disponibles para
-- federala_app sin otorgarlos uno por uno. Las funciones nuevas no son ejecutables por PUBLIC.
ALTER DEFAULT PRIVILEGES FOR ROLE federala_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO federala_app;
ALTER DEFAULT PRIVILEGES FOR ROLE federala_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO federala_app;
ALTER DEFAULT PRIVILEGES FOR ROLE federala_migrate
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Objetos existentes (reejecución después de migrar). Una tabla que no sea de federala_migrate
-- produce un WARNING y queda sin otorgar: verify-post-prisma.sql la informa.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO federala_app;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM federala_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO federala_app;
REVOKE UPDATE ON ALL SEQUENCES IN SCHEMA public FROM federala_app;

-- La aplicación nunca lee ni modifica el historial de migraciones.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM federala_app;
    REVOKE ALL ON TABLE public._prisma_migrations FROM PUBLIC;
    RAISE NOTICE '_prisma_migrations: sin privilegios para federala_app ni PUBLIC';
  ELSE
    RAISE NOTICE '_prisma_migrations todavía no existe: volver a ejecutar este script después de la primera migración';
  END IF;
END
$$;

RESET ROLE;
REVOKE federala_migrate FROM CURRENT_USER;

COMMIT;

\echo 'bootstrap.sql: completado'
