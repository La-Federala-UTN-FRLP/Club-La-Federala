-- Verificaciones de la inicialización de PostgreSQL, anteriores a las migraciones de Prisma.
--
-- Lo ejecuta el Job temporal (modo verify-pre) con el mismo usuario que bootstrap.sql.
-- Los controles estáticos solo leen catálogos. Las pruebas funcionales crean objetos de prueba
-- dentro de una transacción que siempre se revierte: no quedan objetos, datos ni membresías.
-- Termina con error (código distinto de 0) si algún control falla.
--
-- Variables opcionales de psql:
--   migrate_can_create_schema  la misma que bootstrap.sql: cambia lo esperado para CREATE en la base.
--   ensayo_local               acepta una sesión sin TLS (solo para el ensayo local con Docker).

\set ON_ERROR_STOP on
\pset footer off

SET lock_timeout = '5s';
SET statement_timeout = '60s';
SET search_path = pg_catalog;

\if :{?migrate_can_create_schema}
\set esperado_create_db true
\else
\set esperado_create_db false
\endif

\if :{?ensayo_local}
\set tls_obligatorio false
\else
\set tls_obligatorio true
\endif

-- Sin los roles no tiene sentido seguir: los controles siguientes los referencian.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('federala_migrate', 'federala_app')) < 2 THEN
    RAISE EXCEPTION 'Faltan federala_migrate o federala_app: ejecutar bootstrap.sql antes de verificar';
  END IF;
END
$$;

DROP TABLE IF EXISTS pg_temp.verificaciones;
CREATE TEMP TABLE verificaciones (
  orden    serial,
  area     text    NOT NULL,
  control  text    NOT NULL,
  esperado text    NOT NULL,
  obtenido text,
  ok       boolean NOT NULL
);

-- Conexión, TLS y capacidad.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'conexión', 'versión del servidor', '>= 16', current_setting('server_version'),
       current_setting('server_version_num')::int >= 160000
UNION ALL
SELECT 'conexión', 'base actual', 'federala_production', current_database(),
       current_database() = 'federala_production'
UNION ALL
SELECT 'conexión', 'sesión cifrada con TLS', 'ssl = true',
       coalesce(format('ssl = %s, %s, %s', s.ssl, s.version, s.cipher), 'sin datos'),
       coalesce(s.ssl, false) OR NOT :tls_obligatorio
FROM (SELECT 1) AS x
LEFT JOIN pg_stat_ssl AS s ON s.pid = pg_backend_pid()
UNION ALL
SELECT 'conexión', 'password_encryption', 'scram-sha-256', current_setting('password_encryption'),
       current_setting('password_encryption') = 'scram-sha-256'
UNION ALL
SELECT 'capacidad', 'max_connections efectivo (informativo)', 'revisar contra el presupuesto',
       format('max_connections = %s, superuser_reserved_connections = %s, reserved_connections = %s, sesiones actuales = %s',
              current_setting('max_connections'),
              current_setting('superuser_reserved_connections'),
              coalesce(nullif(current_setting('reserved_connections', true), ''), 'n/d'),
              (SELECT count(*) FROM pg_stat_activity)),
       true;

-- La suma de los límites de los dos roles debe caber en las conexiones no reservadas.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'capacidad', 'límites de federala_app + federala_migrate',
       format('<= %s conexiones no reservadas', disponibles), total::text, total <= disponibles
FROM (
  SELECT current_setting('max_connections')::int
           - current_setting('superuser_reserved_connections')::int
           - coalesce(nullif(current_setting('reserved_connections', true), '')::int, 0) AS disponibles,
         (SELECT sum(rolconnlimit) FROM pg_roles
           WHERE rolname IN ('federala_app', 'federala_migrate')) AS total
) AS t;

-- Roles.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'roles', format('%s puede iniciar sesión', rolname), 'LOGIN',
       CASE WHEN rolcanlogin THEN 'LOGIN' ELSE 'NOLOGIN' END, rolcanlogin
FROM pg_roles WHERE rolname IN ('federala_migrate', 'federala_app')
UNION ALL
SELECT 'roles', format('%s sin atributos administrativos', rolname), 'ninguno',
       coalesce(nullif(concat_ws(', ',
         CASE WHEN rolsuper THEN 'SUPERUSER' END,
         CASE WHEN rolcreaterole THEN 'CREATEROLE' END,
         CASE WHEN rolcreatedb THEN 'CREATEDB' END,
         CASE WHEN rolreplication THEN 'REPLICATION' END,
         CASE WHEN rolbypassrls THEN 'BYPASSRLS' END), ''), 'ninguno'),
       NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
FROM pg_roles WHERE rolname IN ('federala_migrate', 'federala_app')
UNION ALL
SELECT 'roles', format('%s con límite de conexiones', rolname), '> 0', rolconnlimit::text, rolconnlimit > 0
FROM pg_roles WHERE rolname IN ('federala_migrate', 'federala_app');

-- Membresías: ninguno de los dos pertenece a otro rol (incluido cloudsqlsuperuser), y nadie
-- puede asumirlos ni heredar sus privilegios. El creador conserva solo ADMIN OPTION.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'roles', format('%s no es miembro de ningún rol', r.rolname), 'ninguno',
       coalesce(string_agg(pg_get_userbyid(m.roleid), ', '), 'ninguno'), count(m.roleid) = 0
FROM pg_roles AS r
LEFT JOIN pg_auth_members AS m ON m.member = r.oid
WHERE r.rolname IN ('federala_migrate', 'federala_app')
GROUP BY r.rolname
UNION ALL
SELECT 'roles', format('nadie puede asumir %s ni heredar sus privilegios', r.rolname), 'ninguno',
       coalesce(string_agg(pg_get_userbyid(m.member), ', '), 'ninguno'), count(m.member) = 0
FROM pg_roles AS r
LEFT JOIN pg_auth_members AS m ON m.roleid = r.oid AND (m.set_option OR m.inherit_option)
WHERE r.rolname IN ('federala_migrate', 'federala_app')
GROUP BY r.rolname;

-- Base de datos. acldefault cubre el caso sin ACL explícita, en el que PUBLIC tiene CONNECT y TEMPORARY.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'base', 'PUBLIC sin privilegios sobre la base', 'ninguno',
       coalesce(string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type), 'ninguno'),
       count(a.privilege_type) = 0
FROM pg_database AS d
LEFT JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) AS a ON a.grantee = 0
WHERE d.datname = current_database();

INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'base', format('%s: %s', p.rol, p.privilegio), p.esperado::text,
       has_database_privilege(p.rol, current_database(), p.privilegio)::text,
       has_database_privilege(p.rol, current_database(), p.privilegio) = p.esperado
FROM (VALUES
  ('federala_migrate', 'CONNECT',   true),
  ('federala_migrate', 'CREATE',    :esperado_create_db),
  ('federala_migrate', 'TEMPORARY', false),
  ('federala_app',     'CONNECT',   true),
  ('federala_app',     'CREATE',    false),
  ('federala_app',     'TEMPORARY', false)
) AS p (rol, privilegio, esperado);

-- Esquema public.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'esquema', 'PUBLIC sin privilegios sobre public', 'ninguno',
       coalesce(string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type), 'ninguno'),
       count(a.privilege_type) = 0
FROM pg_namespace AS n
LEFT JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) AS a ON a.grantee = 0
WHERE n.nspname = 'public';

INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'esquema', format('%s: %s en public', p.rol, p.privilegio), p.esperado::text,
       has_schema_privilege(p.rol, 'public', p.privilegio)::text,
       has_schema_privilege(p.rol, 'public', p.privilegio) = p.esperado
FROM (VALUES
  ('federala_migrate', 'USAGE',  true),
  ('federala_migrate', 'CREATE', true),
  ('federala_app',     'USAGE',  true),
  ('federala_app',     'CREATE', false)
) AS p (rol, privilegio, esperado);

INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'esquema', 'dueño de public (informativo)', 'sin cambios', pg_get_userbyid(nspowner), true
FROM pg_namespace WHERE nspname = 'public';

-- Privilegios por defecto de los objetos que cree federala_migrate.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'privilegios por defecto', format('%s nuevas de federala_migrate para federala_app', e.tipo),
       e.esperado, x.obtenido, x.obtenido = e.esperado
FROM (VALUES
  ('tablas',     'r', 'DELETE, INSERT, SELECT, UPDATE'),
  ('secuencias', 'S', 'SELECT, USAGE')
) AS e (tipo, objtype, esperado)
CROSS JOIN LATERAL (
  SELECT coalesce((
    SELECT string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)
    FROM pg_default_acl AS d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) AS a
    WHERE d.defaclrole = 'federala_migrate'::regrole
      AND d.defaclnamespace = 'public'::regnamespace
      AND d.defaclobjtype = e.objtype::"char"
      AND a.grantee = 'federala_app'::regrole
  ), 'ninguno') AS obtenido
) AS x;

INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'privilegios por defecto', 'funciones nuevas de federala_migrate sin EXECUTE para PUBLIC',
       'sin EXECUTE para PUBLIC',
       CASE
         WHEN d.oid IS NULL THEN 'sin ajuste: PUBLIC conserva EXECUTE'
         WHEN EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) AS a WHERE a.grantee = 0) THEN 'PUBLIC conserva EXECUTE'
         ELSE 'sin EXECUTE para PUBLIC'
       END,
       d.oid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aclexplode(d.defaclacl) AS a WHERE a.grantee = 0)
FROM (SELECT 1) AS x
LEFT JOIN pg_default_acl AS d
  ON d.defaclrole = 'federala_migrate'::regrole AND d.defaclnamespace = 0 AND d.defaclobjtype = 'f';

-- federala_app no es dueño de nada: no puede alterar ni borrar objetos.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'propiedad', 'objetos de federala_app', '0', count(*)::text, count(*) = 0
FROM (
  SELECT oid FROM pg_class     WHERE relowner = 'federala_app'::regrole
  UNION ALL SELECT oid FROM pg_type      WHERE typowner = 'federala_app'::regrole
  UNION ALL SELECT oid FROM pg_namespace WHERE nspowner = 'federala_app'::regrole
  UNION ALL SELECT oid FROM pg_proc      WHERE proowner = 'federala_app'::regrole
) AS o;

SELECT area, control, esperado, obtenido, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS resultado
FROM verificaciones
ORDER BY orden;

DO $$
DECLARE
  fallidas int;
BEGIN
  SELECT count(*) INTO fallidas FROM pg_temp.verificaciones WHERE NOT ok;
  IF fallidas > 0 THEN
    RAISE EXCEPTION 'verify-pre-prisma: % controles fallidos', fallidas;
  END IF;
  RAISE NOTICE 'verify-pre-prisma: controles estáticos aprobados';
END
$$;

-- Pruebas funcionales. Todo ocurre dentro de una transacción que se revierte al final,
-- incluidas las membresías temporales que permiten actuar como cada rol.
BEGIN;
GRANT federala_migrate TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
GRANT federala_app TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;

-- federala_migrate administra el esquema: tipos, tablas, secuencias, índices y cambios de estructura.
SET LOCAL ROLE federala_migrate;
CREATE TYPE public.federala_prueba_estado AS ENUM ('A', 'B');
CREATE TABLE public.federala_prueba (
  id     bigserial PRIMARY KEY,
  estado public.federala_prueba_estado NOT NULL DEFAULT 'A',
  valor  text
);
CREATE INDEX federala_prueba_valor_idx ON public.federala_prueba (valor);
ALTER TABLE public.federala_prueba ADD COLUMN creado timestamptz NOT NULL DEFAULT now();
\echo 'PASS federala_migrate crea tipos, tablas, secuencias e índices y altera tablas en public'
RESET ROLE;

-- federala_app opera datos sobre esos objetos nuevos, sin otorgamientos manuales, y no administra nada.
SET LOCAL ROLE federala_app;
DO $$
BEGIN
  INSERT INTO public.federala_prueba (valor, estado) VALUES ('a', 'B');
  PERFORM 1 FROM public.federala_prueba WHERE valor = 'a' FOR UPDATE;
  UPDATE public.federala_prueba SET valor = 'b' WHERE valor = 'a';
  DELETE FROM public.federala_prueba WHERE valor = 'b';
  RAISE NOTICE 'PASS federala_app: SELECT, INSERT, UPDATE, DELETE, FOR UPDATE y secuencias sobre objetos nuevos';

  BEGIN
    CREATE TABLE public.federala_prueba_app (id int);
    RAISE EXCEPTION 'FAIL federala_app pudo crear una tabla en public';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede crear tablas en public';
  END;

  BEGIN
    ALTER TABLE public.federala_prueba ADD COLUMN extra int;
    RAISE EXCEPTION 'FAIL federala_app pudo alterar una tabla';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede alterar tablas';
  END;

  BEGIN
    DROP TABLE public.federala_prueba;
    RAISE EXCEPTION 'FAIL federala_app pudo borrar una tabla';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede borrar tablas';
  END;

  BEGIN
    TRUNCATE public.federala_prueba;
    RAISE EXCEPTION 'FAIL federala_app pudo vaciar una tabla con TRUNCATE';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede usar TRUNCATE';
  END;

  BEGIN
    CREATE SCHEMA federala_prueba_esquema;
    RAISE EXCEPTION 'FAIL federala_app pudo crear un esquema';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede crear esquemas';
  END;

  BEGIN
    CREATE TEMP TABLE federala_prueba_temporal (id int);
    RAISE EXCEPTION 'FAIL federala_app pudo crear una tabla temporal';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede crear tablas temporales';
  END;
END
$$;
RESET ROLE;
ROLLBACK;

\echo 'verify-pre-prisma.sql: completado'
