-- Último mes, nacional: subclases con su variación, contribución y posición en cada ranking.
CREATE OR REPLACE TABLE resumen_ranking AS
SELECT
  fecha, nivel_ingresos, orden_ingreso, codigo, nombre, division_nombre, peso,
  variacion_mensual, variacion_anual, contribucion_mensual, contribucion_anual,
  100 * contribucion_anual / total_variacion_anual AS participacion_anual,
  ROW_NUMBER() OVER (PARTITION BY nivel_ingresos ORDER BY variacion_mensual DESC)  AS rank_mayor_alza_mensual,
  ROW_NUMBER() OVER (PARTITION BY nivel_ingresos ORDER BY variacion_mensual ASC)   AS rank_mayor_baja_mensual,
  ROW_NUMBER() OVER (PARTITION BY nivel_ingresos ORDER BY variacion_anual DESC)    AS rank_mayor_alza_anual,
  ROW_NUMBER() OVER (PARTITION BY nivel_ingresos ORDER BY contribucion_anual DESC) AS rank_mayor_contribucion_anual
FROM contribuciones
WHERE nivel_canasta = 'Subclase'
  AND fecha = (SELECT MAX(fecha) FROM contribuciones);
