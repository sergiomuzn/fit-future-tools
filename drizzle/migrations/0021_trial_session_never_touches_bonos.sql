CREATE OR REPLACE FUNCTION public.session_is_first_trial(p_id uuid, p_client uuid, p_tipo text, p_estado text, p_fecha date, p_hora time, p_servicio text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT p_client IS NOT NULL
    AND (p_tipo = 'prueba' OR p_estado = 'prueba')
    AND NOT EXISTS (
      SELECT 1 FROM public.sessions s
      WHERE s.client_id = p_client
        AND s.id <> p_id
        AND (s.tipo = 'prueba' OR s.estado = 'prueba')
        AND s.estado <> 'cancelada'
        AND public.session_servicio_slug(s.group_id, s.ocupacion, s.servicio_slug, s.centro_id) IS NOT DISTINCT FROM p_servicio
        AND (s.fecha, s.hora_inicio, s.id) < (p_fecha, p_hora, p_id)
    )
$$;

CREATE OR REPLACE FUNCTION public.session_apply_realizada()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE
  v_bono uuid;
  v_servicio text;
  v_old_servicio text;
  v_rest int;
  old_counted boolean := false;
  new_counted boolean := false;
BEGIN
  v_servicio := public.session_servicio_slug(NEW.group_id, NEW.ocupacion, NEW.servicio_slug, NEW.centro_id);

  IF TG_OP = 'UPDATE' THEN
    v_old_servicio := public.session_servicio_slug(OLD.group_id, OLD.ocupacion, OLD.servicio_slug, OLD.centro_id);
    old_counted := COALESCE(OLD.por_confirmar, false) = false
      AND (
        OLD.estado = 'realizada'
        OR (OLD.estado = 'cancelada' AND COALESCE(OLD.no_contabilizar, false) = false)
      )
      AND NOT public.session_is_first_trial(OLD.id, OLD.client_id, OLD.tipo, OLD.estado::text, OLD.fecha, OLD.hora_inicio, v_old_servicio);
  END IF;

  new_counted := COALESCE(NEW.por_confirmar, false) = false
    AND (
      NEW.estado = 'realizada'
      OR (NEW.estado = 'cancelada' AND COALESCE(NEW.no_contabilizar, false) = false)
    )
    AND NOT public.session_is_first_trial(NEW.id, NEW.client_id, NEW.tipo, NEW.estado::text, NEW.fecha, NEW.hora_inicio, v_servicio);

  IF new_counted AND NOT old_counted AND NEW.client_id IS NOT NULL THEN
    v_bono := public.pick_bono_for_session(NEW.client_id, v_servicio, false);
    IF v_bono IS NOT NULL THEN
      UPDATE public.client_bonos
      SET sesiones_disponibles = sesiones_disponibles - 1,
          sesiones_realizadas = sesiones_realizadas + 1
      WHERE id = v_bono
      RETURNING sesiones_disponibles INTO v_rest;
    ELSE
      INSERT INTO public.client_bonos(
        client_id, bono_catalogo_id, fecha_inicio, sesiones_disponibles, sesiones_realizadas,
        activo, ultimo_bono_nombre, ultimo_bono_fecha, servicio_slug, centro_id
      ) VALUES (NEW.client_id, NULL, NEW.fecha, 0, 1, true, NULL, NEW.fecha, v_servicio, NEW.centro_id);
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND old_counted AND NOT new_counted AND OLD.client_id IS NOT NULL THEN
    v_bono := public.pick_bono_for_session(OLD.client_id, v_servicio, true);
    IF v_bono IS NOT NULL THEN
      UPDATE public.client_bonos
      SET sesiones_disponibles = sesiones_disponibles + 1,
          sesiones_realizadas = GREATEST(sesiones_realizadas - 1, 0)
      WHERE id = v_bono;
    END IF;
  END IF;

  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.session_restore_on_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE
  v_bono uuid;
  v_servicio text;
  was_counted boolean := false;
BEGIN
  v_servicio := public.session_servicio_slug(OLD.group_id, OLD.ocupacion, OLD.servicio_slug, OLD.centro_id);
  was_counted := COALESCE(OLD.por_confirmar, false) = false
    AND (
      OLD.estado = 'realizada'
      OR (OLD.estado = 'cancelada' AND COALESCE(OLD.no_contabilizar, false) = false)
    )
    AND NOT public.session_is_first_trial(OLD.id, OLD.client_id, OLD.tipo, OLD.estado::text, OLD.fecha, OLD.hora_inicio, v_servicio);

  IF was_counted AND OLD.client_id IS NOT NULL THEN
    v_bono := public.pick_bono_for_session(OLD.client_id, v_servicio, true);
    IF v_bono IS NOT NULL THEN
      UPDATE public.client_bonos
      SET sesiones_disponibles = sesiones_disponibles + 1,
          sesiones_realizadas = GREATEST(sesiones_realizadas - 1, 0),
          activo = CASE WHEN sesiones_disponibles + 1 > 0 THEN true ELSE activo END
      WHERE id = v_bono;
    END IF;
  END IF;

  RETURN OLD;
END $function$;