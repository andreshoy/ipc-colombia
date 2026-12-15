-- Último mes: índice y variaciones del total nacional por nivel de ingreso.
CREATE OR REPLACE TABLE resumen_kpi AS
WITH serie AS (
  SELECT fecha, nivel_ingresos, orden_ingreso, numero_indice,
         variacion_mensual, variacion_anual, variacion_anio_corrido,
         LAG(variacion_anual, 1)  OVER w AS variacion_anual_mes_anterior,
         LAG(variacion_anual, 12) OVER w AS variacion_anual_hace_un_anio
  FROM ipc_consulta
  WHERE ciudad = 'NACIONAL' AND nivel_canasta = 'Total'
  WINDOW w AS (PARTITION BY nivel_ingresos ORDER BY fecha)
)
SELECT *, variacion_anual - variacion_anual_mes_anterior AS cambio_anual_vs_mes_anterior
FROM serie
WHERE fecha = (SELECT MAX(fecha) FROM ipc_consulta);
