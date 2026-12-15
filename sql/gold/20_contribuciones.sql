-- Contribución (p.p.) de cada división y subclase a la inflación nacional, por nivel de ingreso.
--
--   contribución anual = peso x (índice hoy - índice hace 12 meses) / índice total hace 12 meses
--
-- Las contribuciones de las 12 divisiones (o de las 188 subclases) suman la variación del total.
-- Solo para el nacional: el DANE no publica pesos por ciudad x subclase.
-- UNPIVOT convierte las columnas de peso por nivel de ingreso (pobres, altos, ...) en filas.
CREATE OR REPLACE TABLE contribuciones AS
WITH pesos_columnas AS (
  SELECT 'Division' AS nivel_canasta, division_codigo AS codigo, pobres, vulnerables, clase_media, altos, total
  FROM ponderadores_division
  UNION ALL
  SELECT 'Subclase', subclase_codigo, pobres, vulnerables, clase_media, altos, total
  FROM ponderadores_subclase
),
pesos AS (
  SELECT
    nivel_canasta, codigo, peso,
    CASE columna
      WHEN 'pobres' THEN 'Pobres' WHEN 'vulnerables' THEN 'Vulnerables'
      WHEN 'clase_media' THEN 'Clase Media' WHEN 'altos' THEN 'Ingresos Altos'
      WHEN 'total' THEN 'Total Nivel de Ingresos'
    END AS nivel_ingresos
  FROM (
    UNPIVOT pesos_columnas
    ON pobres, vulnerables, clase_media, altos, total
    INTO NAME columna VALUE peso
  )
),
nacional AS (
  SELECT
    fecha, anio, mes, nivel_ingresos, orden_ingreso, nivel_canasta, codigo, nombre,
    division_codigo, division_nombre, numero_indice, variacion_mensual, variacion_anual,
    numero_indice / (1 + variacion_mensual / 100) AS indice_mes_anterior,
    numero_indice / (1 + variacion_anual / 100)   AS indice_hace_12_meses
  FROM ipc_consulta
  WHERE ciudad = 'NACIONAL'
),
total AS (
  SELECT fecha, nivel_ingresos,
         indice_mes_anterior  AS total_mes_anterior,
         indice_hace_12_meses AS total_hace_12_meses,
         variacion_mensual    AS total_variacion_mensual,
         variacion_anual      AS total_variacion_anual
  FROM nacional
  WHERE nivel_canasta = 'Total'
)
SELECT
  n.fecha, n.anio, n.mes, n.nivel_ingresos, n.orden_ingreso, n.nivel_canasta,
  n.codigo, n.nombre, n.division_codigo, n.division_nombre,
  p.peso,
  n.numero_indice, n.variacion_mensual, n.variacion_anual,
  p.peso * (n.numero_indice - n.indice_mes_anterior)  / t.total_mes_anterior  AS contribucion_mensual,
  p.peso * (n.numero_indice - n.indice_hace_12_meses) / t.total_hace_12_meses AS contribucion_anual,
  t.total_variacion_mensual, t.total_variacion_anual
FROM nacional n
JOIN pesos p USING (nivel_canasta, codigo, nivel_ingresos)
JOIN total t USING (fecha, nivel_ingresos);
