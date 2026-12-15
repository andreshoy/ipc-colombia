-- Brechas de inflación (p.p.) entre un grupo y su referencia, para el Total y las 12 divisiones:
--   ingreso          cada nivel de ingreso vs. total nacional (dominio oficial)
--   pobres_vs_altos  Pobres vs. Ingresos Altos
--   ciudad           cada ciudad vs. nacional (Total de ingresos, dominio oficial)
-- Con LAG se ve si la brecha se abrió o cerró frente al mes anterior y al mismo mes del año pasado.
CREATE OR REPLACE TABLE brechas AS
WITH base AS (
  SELECT fecha, nivel_ingresos, ciudad, nivel_canasta, codigo, nombre, variacion_mensual, variacion_anual
  FROM ipc_consulta
  WHERE es_oficial AND nivel_canasta IN ('Total', 'Division')
),
nacional_total AS (
  SELECT * FROM base WHERE ciudad = 'NACIONAL' AND nivel_ingresos = 'Total Nivel de Ingresos'
),
pares AS (
  SELECT 'ingreso' AS tipo, g.fecha, g.nivel_canasta, g.codigo, g.nombre,
         g.nivel_ingresos AS grupo, 'Total Nivel de Ingresos' AS referencia,
         g.variacion_mensual AS vm_grupo, r.variacion_mensual AS vm_ref,
         g.variacion_anual   AS va_grupo, r.variacion_anual   AS va_ref
  FROM base g JOIN nacional_total r USING (fecha, nivel_canasta, codigo)
  WHERE g.ciudad = 'NACIONAL' AND g.nivel_ingresos <> 'Total Nivel de Ingresos'
  UNION ALL
  SELECT 'pobres_vs_altos', g.fecha, g.nivel_canasta, g.codigo, g.nombre,
         'Pobres', 'Ingresos Altos',
         g.variacion_mensual, r.variacion_mensual, g.variacion_anual, r.variacion_anual
  FROM base g JOIN base r USING (fecha, ciudad, nivel_canasta, codigo)
  WHERE g.ciudad = 'NACIONAL' AND g.nivel_ingresos = 'Pobres' AND r.nivel_ingresos = 'Ingresos Altos'
  UNION ALL
  SELECT 'ciudad', g.fecha, g.nivel_canasta, g.codigo, g.nombre,
         g.ciudad, 'NACIONAL',
         g.variacion_mensual, r.variacion_mensual, g.variacion_anual, r.variacion_anual
  FROM base g JOIN nacional_total r USING (fecha, nivel_canasta, codigo)
  WHERE g.ciudad <> 'NACIONAL' AND g.nivel_ingresos = 'Total Nivel de Ingresos'
),
con_brecha AS (
  SELECT *, va_grupo - va_ref AS brecha_anual, vm_grupo - vm_ref AS brecha_mensual
  FROM pares
)
SELECT
  tipo, fecha, year(fecha) AS anio, month(fecha) AS mes, nivel_canasta, codigo, nombre, grupo, referencia,
  va_grupo AS variacion_anual_grupo, va_ref AS variacion_anual_referencia, brecha_anual,
  vm_grupo AS variacion_mensual_grupo, vm_ref AS variacion_mensual_referencia, brecha_mensual,
  brecha_anual - IF(LAG(fecha, 1)  OVER w = fecha - INTERVAL 1 MONTH,  LAG(brecha_anual, 1)  OVER w, NULL)
    AS cambio_brecha_vs_mes_anterior,
  brecha_anual - IF(LAG(fecha, 12) OVER w = fecha - INTERVAL 12 MONTH, LAG(brecha_anual, 12) OVER w, NULL)
    AS cambio_brecha_vs_anio_anterior
FROM con_brecha
WINDOW w AS (PARTITION BY tipo, grupo, nivel_canasta, codigo ORDER BY fecha);
