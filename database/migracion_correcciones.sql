-- ==============================================================================
-- NOVA SOUND · Migración de correcciones de la auditoría (rama correcciones/auditoria)
-- Idempotente: se puede ejecutar varias veces sin efectos adicionales.
-- Se aplica después de schema_completo_actualizado.sql + INSERTS_CATALOGOS_OFICIALES.sql.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- Bloque 2 · Matriz de permisos ajustada al caso §8 y a las decisiones de Angel
-- ------------------------------------------------------------------------------
-- D4: el Inspector de Calidad solo dictamina; la prueba funcional la hacen Operador y Líder
DELETE FROM rol_permisos
WHERE id_rol = 3
  AND id_permiso = (SELECT id FROM permisos WHERE codigo_permiso = 'PRUEBA_EVALUAR');

-- D3: el cierre de turno lo consolida el Líder; el Subgerente solo autoriza correcciones
DELETE FROM rol_permisos
WHERE id_rol = 6
  AND id_permiso = (SELECT id FROM permisos WHERE codigo_permiso = 'TURNO_CERRAR');

-- ------------------------------------------------------------------------------
-- Bloque 3 · F-10: una caja solo puede estar cargada en un embarque a la vez
-- (solo se crea si los datos actuales no tienen ya cajas duplicadas; el backend lo valida igual)
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM embarque_caja WHERE fecha_retiro IS NULL GROUP BY id_caja HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS ux_embarque_caja_activa ON embarque_caja (id_caja) WHERE fecha_retiro IS NULL;
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- Bloque 4 · RN-03: la unidad guarda el modelo y el color con que nació
-- (las unidades existentes toman los de su orden; después son obligatorios)
-- ------------------------------------------------------------------------------
ALTER TABLE unidades ADD COLUMN IF NOT EXISTS id_modelo INT REFERENCES modelos(id);
ALTER TABLE unidades ADD COLUMN IF NOT EXISTS id_color INT REFERENCES colores(id);

UPDATE unidades u
SET id_modelo = COALESCE(u.id_modelo, o.id_modelo),
    id_color = COALESCE(u.id_color, o.id_color)
FROM ordenes o
WHERE o.id = u.id_orden
  AND (u.id_modelo IS NULL OR u.id_color IS NULL);

ALTER TABLE unidades ALTER COLUMN id_modelo SET NOT NULL;
ALTER TABLE unidades ALTER COLUMN id_color SET NOT NULL;

-- ------------------------------------------------------------------------------
-- Bloque 5 · Conteos por etapa, órdenes y cierre de turno
-- ------------------------------------------------------------------------------
-- CASO-02 / RF-33: una re-prueba apunta a la prueba reprobada que repite (cada reprobada se re-prueba una vez)
ALTER TABLE prueba_funcional ADD COLUMN IF NOT EXISTS id_prueba_origen INT REFERENCES prueba_funcional(id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_prueba_origen ON prueba_funcional (id_prueba_origen) WHERE id_prueba_origen IS NOT NULL;

-- INC-A: el cierre explica dónde quedó la diferencia entre etapas
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_reprobadas_pendientes INT NOT NULL DEFAULT 0;
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_retrabajo INT NOT NULL DEFAULT 0;
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_retencion INT NOT NULL DEFAULT 0;
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_pendientes_calidad INT NOT NULL DEFAULT 0;
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_liberadas_sin_empacar INT NOT NULL DEFAULT 0;
ALTER TABLE cierres_turno ADD COLUMN IF NOT EXISTS piezas_empacadas_sin_embarcar INT NOT NULL DEFAULT 0;

-- INC-D: un solo cierre por fecha, turno y línea (si ya hubiera duplicados, el índice no se crea; el backend lo valida igual)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM cierres_turno GROUP BY fecha, id_turno, id_linea HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cierre_turno ON cierres_turno (fecha, id_turno, id_linea);
  END IF;
END $$;

-- RF-08: los valores corregidos que captura el líder viajan en la solicitud
ALTER TABLE solicitudes_autorizacion ADD COLUMN IF NOT EXISTS datos_propuestos JSONB;

-- RF-02: estado "Asignada" (Programada → Asignada → En Proceso)
ALTER TABLE ordenes DROP CONSTRAINT IF EXISTS ordenes_estado_check;
ALTER TABLE ordenes ADD CONSTRAINT ordenes_estado_check
  CHECK (estado IN ('Programada', 'Asignada', 'En Proceso', 'Pausada', 'Completada', 'Cancelada'));

-- ------------------------------------------------------------------------------
-- Bloque 6 · RF-32: los catálogos se desactivan en lugar de borrarse (clientes y defectos ya tenían "activo")
-- ------------------------------------------------------------------------------
ALTER TABLE modelos ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE colores ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE;

-- ------------------------------------------------------------------------------
-- Bloque 7 · DOC-06: la bitácora y los historiales son de solo lectura (solo INSERT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_historial_inmutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo lectura: los registros de auditoría no se modifican ni se borran.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bitacora_inmutable ON bitacora;
CREATE TRIGGER trg_bitacora_inmutable BEFORE UPDATE OR DELETE ON bitacora
  FOR EACH ROW EXECUTE FUNCTION fn_historial_inmutable();
DROP TRIGGER IF EXISTS trg_bitacora_sin_truncate ON bitacora;
CREATE TRIGGER trg_bitacora_sin_truncate BEFORE TRUNCATE ON bitacora
  FOR EACH STATEMENT EXECUTE FUNCTION fn_historial_inmutable();

DROP TRIGGER IF EXISTS trg_historial_ordenes_inmutable ON historial_ordenes;
CREATE TRIGGER trg_historial_ordenes_inmutable BEFORE UPDATE OR DELETE ON historial_ordenes
  FOR EACH ROW EXECUTE FUNCTION fn_historial_inmutable();
DROP TRIGGER IF EXISTS trg_historial_unidades_inmutable ON historial_unidades;
CREATE TRIGGER trg_historial_unidades_inmutable BEFORE UPDATE OR DELETE ON historial_unidades
  FOR EACH ROW EXECUTE FUNCTION fn_historial_inmutable();
DROP TRIGGER IF EXISTS trg_embarque_historial_inmutable ON embarque_historial;
CREATE TRIGGER trg_embarque_historial_inmutable BEFORE UPDATE OR DELETE ON embarque_historial
  FOR EACH ROW EXECUTE FUNCTION fn_historial_inmutable();

-- ------------------------------------------------------------------------------
-- Bloque 7 · RNF-08: borrar un registro principal ya no borra su historial (RESTRICT en lugar de CASCADE)
-- ------------------------------------------------------------------------------
ALTER TABLE historial_ordenes DROP CONSTRAINT IF EXISTS historial_ordenes_id_orden_fkey,
  ADD CONSTRAINT historial_ordenes_id_orden_fkey FOREIGN KEY (id_orden) REFERENCES ordenes(id) ON DELETE RESTRICT;
ALTER TABLE historial_unidades DROP CONSTRAINT IF EXISTS historial_unidades_id_unidad_fkey,
  ADD CONSTRAINT historial_unidades_id_unidad_fkey FOREIGN KEY (id_unidad) REFERENCES unidades(id) ON DELETE RESTRICT;
ALTER TABLE inspecciones_calidad DROP CONSTRAINT IF EXISTS inspecciones_calidad_id_unidad_fkey,
  ADD CONSTRAINT inspecciones_calidad_id_unidad_fkey FOREIGN KEY (id_unidad) REFERENCES unidades(id) ON DELETE RESTRICT;
ALTER TABLE detalle_defectos_unidad DROP CONSTRAINT IF EXISTS detalle_defectos_unidad_id_inspeccion_fkey,
  ADD CONSTRAINT detalle_defectos_unidad_id_inspeccion_fkey FOREIGN KEY (id_inspeccion) REFERENCES inspecciones_calidad(id) ON DELETE RESTRICT;
ALTER TABLE embarque_caja DROP CONSTRAINT IF EXISTS embarque_caja_id_embarque_fkey,
  ADD CONSTRAINT embarque_caja_id_embarque_fkey FOREIGN KEY (id_embarque) REFERENCES embarque(id) ON DELETE RESTRICT;
ALTER TABLE embarque_historial DROP CONSTRAINT IF EXISTS embarque_historial_id_embarque_fkey,
  ADD CONSTRAINT embarque_historial_id_embarque_fkey FOREIGN KEY (id_embarque) REFERENCES embarque(id) ON DELETE RESTRICT;
ALTER TABLE defectos_ensamble DROP CONSTRAINT IF EXISTS defectos_ensamble_id_ensamble_fkey,
  ADD CONSTRAINT defectos_ensamble_id_ensamble_fkey FOREIGN KEY (id_ensamble) REFERENCES ensamble(id) ON DELETE RESTRICT;
ALTER TABLE prueba_defectos DROP CONSTRAINT IF EXISTS prueba_defectos_id_prueba_fkey,
  ADD CONSTRAINT prueba_defectos_id_prueba_fkey FOREIGN KEY (id_prueba) REFERENCES prueba_funcional(id) ON DELETE RESTRICT;
