-- Último mes: brechas de inflación y su cambio frente al mes anterior y al año anterior.
CREATE OR REPLACE TABLE resumen_brechas AS
SELECT *
FROM brechas
WHERE fecha = (SELECT MAX(fecha) FROM brechas);
