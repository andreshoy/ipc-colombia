-- Contribución (p.p.) de cada rubro a la variación de su rubro padre, en cascada:
-- subclase -> clase -> grupo -> división -> total. Solo nacional (no hay pesos por ciudad).
--
--   contribución anual = (peso / peso del padre) x (índice - índice hace 12 meses) / índice del padre hace 12 meses x 100
--
-- Los pesos de clase, grupo y división se obtienen sumando los de sus subclases.
-- Precisión: para los hijos del total y de cada división, las contribuciones suman la variación
-- del padre con error <= 0,1 p.p. Dentro de grupos y clases los pesos publicados (redondeados a
-- 2 decimales, p. ej. 0,01) no alcanzan y el error llega a varios puntos: el tablero solo usa
-- las contribuciones de divisiones y grupos (padres = total y divisiones).
CREATE OR REPLACE TABLE contribuciones_padre AS
WITH pesos_subclase AS (
  SELECT * FROM (
    UNPIVOT ponderadores_subclase
    ON pobres, vulnerables, clase_media, altos, total
    INTO NAME columna VALUE peso
  )
),
pesos_niveles AS (
  SELECT columna, subclase_codigo AS codigo, peso FROM pesos_subclase
  UNION ALL SELECT columna, clase_codigo, SUM(peso) FROM pesos_subclase GROUP BY ALL
  UNION ALL SELECT columna, grupo_codigo, SUM(peso) FROM pesos_subclase GROUP BY ALL
  UNION ALL SELECT columna, division_codigo, SUM(peso) FROM pesos_subclase GROUP BY ALL
  UNION ALL SELECT columna, '00000000', SUM(peso) FROM pesos_subclase GROUP BY ALL
),
pesos AS (
  SELECT
    codigo, peso,
    CASE columna
      WHEN 'pobres' THEN 'Pobres' WHEN 'vulnerables' THEN 'Vulnerables'
      WHEN 'clase_media' THEN 'Clase Media' WHEN 'altos' THEN 'Ingresos Altos'
      WHEN 'total' THEN 'Total Nivel de Ingresos'
    END AS nivel_ingresos
  FROM pesos_niveles
),
nacional AS (
  SELECT
    fecha, nivel_ingresos, nivel_canasta, codigo, nombre,
    CASE nivel_canasta
      WHEN 'Division' THEN '00000000' WHEN 'Grupo' THEN division_codigo
      WHEN 'Clase' THEN grupo_codigo WHEN 'Subclase' THEN clase_codigo
    END AS padre,
    numero_indice, variacion_mensual, variacion_anual,
    numero_indice / (1 + variacion_mensual / 100) AS indice_mes_anterior,
    numero_indice / (1 + variacion_anual / 100)   AS indice_hace_12_meses
  FROM ipc_consulta
  WHERE ciudad = 'NACIONAL'
)
SELECT
  h.fecha, h.nivel_ingresos, h.nivel_canasta, h.codigo, h.nombre, h.padre,
  ph.peso, pp.peso AS peso_padre,
  h.variacion_mensual, h.variacion_anual,
  100 * ph.peso / NULLIF(pp.peso, 0) * (h.numero_indice - h.indice_mes_anterior)  / p.indice_mes_anterior  AS contribucion_mensual,
  100 * ph.peso / NULLIF(pp.peso, 0) * (h.numero_indice - h.indice_hace_12_meses) / p.indice_hace_12_meses AS contribucion_anual,
  p.variacion_mensual AS padre_variacion_mensual,
  p.variacion_anual   AS padre_variacion_anual
FROM nacional h
JOIN nacional p ON p.fecha = h.fecha AND p.nivel_ingresos = h.nivel_ingresos AND p.codigo = h.padre
JOIN pesos ph ON ph.codigo = h.codigo AND ph.nivel_ingresos = h.nivel_ingresos
JOIN pesos pp ON pp.codigo = h.padre AND pp.nivel_ingresos = h.nivel_ingresos
WHERE h.padre IS NOT NULL;
