-- Verificaciones posteriores a las migraciones de Prisma.
--
-- Orden: prisma migrate deploy → bootstrap.sql otra vez (quita a federala_app los privilegios
-- sobre _prisma_migrations) → este script (modo verify-post del Job).
-- Repite todos los controles de verify-pre-prisma.sql y agrega los de los objetos reales.
-- No lee ni modifica datos de negocio. Termina con error si algún control falla.

\ir verify-pre-prisma.sql

SET search_path = pg_catalog;

DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NULL THEN
    RAISE EXCEPTION 'No existe public._prisma_migrations: ejecutar prisma migrate deploy antes de verify-post';
  END IF;
END
$$;

-- El historial de migraciones solo lo puede leer su dueño: se consulta como federala_migrate,
-- con una membresía temporal que se revierte.
BEGIN;
GRANT federala_migrate TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE federala_migrate;
SELECT count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS migraciones_aplicadas,
       count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)     AS migraciones_incompletas
FROM public._prisma_migrations
\gset
RESET ROLE;
ROLLBACK;

TRUNCATE verificaciones;

-- Migraciones.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'migraciones', 'migraciones aplicadas (comparar con Backend/prisma/migrations)', '> 0',
       :'migraciones_aplicadas', :migraciones_aplicadas > 0
UNION ALL
SELECT 'migraciones', 'migraciones incompletas o fallidas', '0',
       :'migraciones_incompletas', :migraciones_incompletas = 0
UNION ALL
SELECT 'migraciones', 'dueño de _prisma_migrations', 'federala_migrate',
       pg_get_userbyid(relowner), relowner = 'federala_migrate'::regrole
FROM pg_class WHERE oid = 'public._prisma_migrations'::regclass;

-- Propiedad: todo lo que hay en public es de federala_migrate.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'propiedad', 'tablas, vistas y secuencias de public cuyo dueño no es federala_migrate', 'ninguna',
       coalesce(string_agg(format('%s (%s)', c.relname, pg_get_userbyid(c.relowner)), ', ' ORDER BY c.relname), 'ninguna'),
       count(*) = 0
FROM pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
  AND c.relowner <> 'federala_migrate'::regrole
UNION ALL
SELECT 'propiedad', 'tipos propios de public cuyo dueño no es federala_migrate', 'ninguno',
       coalesce(string_agg(format('%s (%s)', t.typname, pg_get_userbyid(t.typowner)), ', ' ORDER BY t.typname), 'ninguno'),
       count(*) = 0
FROM pg_type AS t
WHERE t.typnamespace = 'public'::regnamespace
  AND t.typtype IN ('e', 'd', 'r', 'm', 'c')
  AND t.typrelid = 0
  AND t.typowner <> 'federala_migrate'::regrole
UNION ALL
SELECT 'propiedad', 'tablas de public (informativo)', 'según el esquema de Prisma', count(*)::text, true
FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p');

-- federala_app: CRUD completo sobre cada tabla de negocio, nada más.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'federala_app', 'tablas sin SELECT, INSERT, UPDATE o DELETE', 'ninguna',
       coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'ninguna'), count(*) = 0
FROM pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind IN ('r', 'p')
  AND c.relname <> '_prisma_migrations'
  AND NOT (has_table_privilege('federala_app', c.oid, 'SELECT')
       AND has_table_privilege('federala_app', c.oid, 'INSERT')
       AND has_table_privilege('federala_app', c.oid, 'UPDATE')
       AND has_table_privilege('federala_app', c.oid, 'DELETE'))
UNION ALL
SELECT 'federala_app', 'tablas con TRUNCATE, REFERENCES, TRIGGER o MAINTAIN', 'ninguna',
       coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'ninguna'), count(*) = 0
FROM pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind IN ('r', 'p')
  AND (has_table_privilege('federala_app', c.oid, 'TRUNCATE')
    OR has_table_privilege('federala_app', c.oid, 'REFERENCES')
    OR has_table_privilege('federala_app', c.oid, 'TRIGGER')
    OR CASE WHEN current_setting('server_version_num')::int >= 170000
            THEN has_table_privilege('federala_app', c.oid, 'MAINTAIN')
            ELSE false END)
UNION ALL
SELECT 'federala_app', 'privilegios sobre _prisma_migrations', 'ninguno',
       coalesce(nullif(concat_ws(', ',
         CASE WHEN has_table_privilege('federala_app', 'public._prisma_migrations', 'SELECT') THEN 'SELECT' END,
         CASE WHEN has_table_privilege('federala_app', 'public._prisma_migrations', 'INSERT') THEN 'INSERT' END,
         CASE WHEN has_table_privilege('federala_app', 'public._prisma_migrations', 'UPDATE') THEN 'UPDATE' END,
         CASE WHEN has_table_privilege('federala_app', 'public._prisma_migrations', 'DELETE') THEN 'DELETE' END,
         CASE WHEN has_table_privilege('federala_app', 'public._prisma_migrations', 'TRUNCATE') THEN 'TRUNCATE' END), ''), 'ninguno'),
       NOT has_table_privilege('federala_app', 'public._prisma_migrations', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
UNION ALL
SELECT 'federala_app', 'secuencias sin USAGE', 'ninguna',
       coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'ninguna'), count(*) = 0
FROM pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  -- CASE fija el orden: has_sequence_privilege falla si el planificador la evalúa sobre una tabla.
  AND CASE WHEN c.relkind = 'S' THEN NOT has_sequence_privilege('federala_app', c.oid, 'USAGE') ELSE false END
UNION ALL
SELECT 'federala_app', 'tipos de public sin USAGE', 'ninguno',
       coalesce(string_agg(t.typname, ', ' ORDER BY t.typname), 'ninguno'), count(*) = 0
FROM pg_type AS t
WHERE t.typnamespace = 'public'::regnamespace
  AND t.typtype IN ('e', 'd', 'r', 'm', 'c')
  AND t.typrelid = 0
  AND NOT has_type_privilege('federala_app', t.oid, 'USAGE');

-- PUBLIC no tiene privilegios sobre tablas ni funciones de public.
INSERT INTO verificaciones (area, control, esperado, obtenido, ok)
SELECT 'PUBLIC', 'tablas y secuencias de public con privilegios para PUBLIC', 'ninguna',
       coalesce(string_agg(DISTINCT c.relname, ', '), 'ninguna'), count(a.privilege_type) = 0
FROM pg_class AS c
JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner))) AS a
  ON a.grantee = 0
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
UNION ALL
SELECT 'PUBLIC', 'funciones de public ejecutables por PUBLIC', 'ninguna',
       coalesce(string_agg(DISTINCT p.proname, ', '), 'ninguna'), count(a.privilege_type) = 0
FROM pg_proc AS p
JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) AS a ON a.grantee = 0
WHERE p.pronamespace = 'public'::regnamespace;

SELECT area, control, esperado, obtenido, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS resultado
FROM verificaciones
ORDER BY orden;

DO $$
DECLARE
  fallidas int;
BEGIN
  SELECT count(*) INTO fallidas FROM pg_temp.verificaciones WHERE NOT ok;
  IF fallidas > 0 THEN
    RAISE EXCEPTION 'verify-post-prisma: % controles fallidos', fallidas;
  END IF;
  RAISE NOTICE 'verify-post-prisma: controles estáticos aprobados';
END
$$;

-- Prueba funcional: federala_app no puede leer ni modificar el historial de migraciones.
BEGIN;
GRANT federala_app TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
SET LOCAL ROLE federala_app;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public._prisma_migrations LIMIT 1;
    RAISE EXCEPTION 'FAIL federala_app pudo leer _prisma_migrations';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede leer _prisma_migrations';
  END;

  BEGIN
    UPDATE public._prisma_migrations SET logs = logs WHERE false;
    RAISE EXCEPTION 'FAIL federala_app pudo modificar _prisma_migrations';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede modificar _prisma_migrations';
  END;

  BEGIN
    DELETE FROM public._prisma_migrations WHERE false;
    RAISE EXCEPTION 'FAIL federala_app pudo borrar filas de _prisma_migrations';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS federala_app no puede borrar filas de _prisma_migrations';
  END;
END
$$;
RESET ROLE;
ROLLBACK;

\echo 'verify-post-prisma.sql: completado'
