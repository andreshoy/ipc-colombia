-- IPC base dic-2018 = 100 con variaciones (%).
-- Una fila por fecha x nivel_ingresos x ciudad x nivel_canasta x codigo.
--
-- LAG(x, 12) OVER w trae el valor de 12 filas atrás dentro de la misma serie. Solo se usa si esa
-- fila es exactamente de 12 meses antes; si faltara un mes, la variación queda NULL en vez de
-- salir mal calculada. El año corrido compara con diciembre del año anterior.
CREATE OR REPLACE TABLE ipc_consulta AS
WITH con_rezagos AS (
  SELECT
    *,
    IF(LAG(fecha, 1)  OVER w = fecha - INTERVAL 1 MONTH,  LAG(numero_indice, 1)  OVER w, NULL) AS indice_mes_anterior,
    IF(LAG(fecha, 12) OVER w = fecha - INTERVAL 12 MONTH, LAG(numero_indice, 12) OVER w, NULL) AS indice_hace_12_meses
  FROM silver
  WINDOW w AS (PARTITION BY nivel_ingresos, ciudad, nivel_canasta, codigo ORDER BY fecha)
),
diciembres AS (
  SELECT nivel_ingresos, ciudad, nivel_canasta, codigo, anio + 1 AS anio, numero_indice AS indice_dic_anterior
  FROM silver
  WHERE mes = 12
)
SELECT
  c.fecha, c.anio, c.mes,
  c.dominio,
  c.dominio IN ('geografico', 'ingresos') AS es_oficial,
  c.nivel_ingresos,
  CASE c.nivel_ingresos
    WHEN 'Total Nivel de Ingresos' THEN 0 WHEN 'Pobres' THEN 1 WHEN 'Vulnerables' THEN 2
    WHEN 'Clase Media' THEN 3 WHEN 'Ingresos Altos' THEN 4
  END AS orden_ingreso,
  c.ciudad,
  c.nivel_canasta,
  CASE c.nivel_canasta
    WHEN 'Total' THEN 0 WHEN 'Division' THEN 1 WHEN 'Grupo' THEN 2 WHEN 'Clase' THEN 3 WHEN 'Subclase' THEN 4
  END AS orden_canasta,
  c.codigo, c.nombre,
  c.division_codigo, c.division_nombre,
  c.grupo_codigo, c.grupo_nombre,
  c.clase_codigo, c.clase_nombre,
  c.numero_indice,
  100 * (c.numero_indice / c.indice_mes_anterior - 1)  AS variacion_mensual,
  100 * (c.numero_indice / c.indice_hace_12_meses - 1) AS variacion_anual,
  100 * (c.numero_indice / d.indice_dic_anterior - 1)  AS variacion_anio_corrido
FROM con_rezagos c
LEFT JOIN diciembres d
  USING (nivel_ingresos, ciudad, nivel_canasta, codigo, anio);
