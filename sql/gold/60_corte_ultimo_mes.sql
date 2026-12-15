-- Último mes, todas las series (ciudad x nivel de ingreso x rubro): lo que necesita el
-- "Resumen del mes" para responder a cualquier combinación de filtros.
-- contribucion_* : aporte al rubro padre (solo nacional); contribucion_total_anual: aporte a la
-- inflación total del mismo nivel de ingreso (solo nacional, tabla contribuciones).
CREATE OR REPLACE TABLE corte_ultimo_mes AS
WITH serie AS (
  SELECT
    fecha, ciudad, nivel_ingresos, codigo,
    variacion_mensual, variacion_anual, variacion_anio_corrido,
    LAG(variacion_anual, 1)  OVER w AS variacion_anual_mes_anterior,
    LAG(variacion_anual, 12) OVER w AS variacion_anual_hace_un_anio
  FROM ipc_consulta
  WINDOW w AS (PARTITION BY ciudad, nivel_ingresos, nivel_canasta, codigo ORDER BY fecha)
)
SELECT
  s.*,
  c.contribucion_mensual, c.contribucion_anual,
  t.contribucion_anual AS contribucion_total_anual
FROM serie s
LEFT JOIN contribuciones_padre c
  ON s.ciudad = 'NACIONAL' AND c.fecha = s.fecha AND c.nivel_ingresos = s.nivel_ingresos AND c.codigo = s.codigo
LEFT JOIN contribuciones t
  ON s.ciudad = 'NACIONAL' AND t.fecha = s.fecha AND t.nivel_ingresos = s.nivel_ingresos
  AND t.codigo = s.codigo AND t.nivel_canasta = 'Subclase'
WHERE s.fecha = (SELECT MAX(fecha) FROM ipc_consulta);
