CREATE OR REPLACE FUNCTION public.close_completed_first_trial_bono()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE v_servicio text; v_bono uuid;
BEGIN
  IF NEW.client_id IS NULL OR NEW.estado <> 'realizada' THEN RETURN NEW; END IF;
  v_servicio := public.session_servicio_slug(NEW.group_id, NEW.ocupacion, NEW.servicio_slug, NEW.centro_id);
  IF NOT public.session_is_first_trial(NEW.id,NEW.client_id,NEW.tipo,NEW.estado::text,NEW.fecha,NEW.hora_inicio,v_servicio) THEN RETURN NEW; END IF;
  SELECT cb.id INTO v_bono FROM public.client_bonos cb
  LEFT JOIN public.bonos_catalogo bc ON bc.id=cb.bono_catalogo_id
  WHERE cb.client_id=NEW.client_id AND cb.centro_id=NEW.centro_id
    AND COALESCE(bc.tipo,cb.tipo)='prueba'
    AND COALESCE(bc.servicio_slug,cb.servicio_slug) IS NOT DISTINCT FROM v_servicio
  ORDER BY cb.fecha_inicio,cb.created_at,cb.id LIMIT 1;
  IF v_bono IS NOT NULL THEN
    UPDATE public.client_bonos SET sesiones_disponibles=0,sesiones_realizadas=1,activo=false
    WHERE id=v_bono AND (sesiones_disponibles<>0 OR sesiones_realizadas<>1 OR activo);
  ELSE
    INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,ultimo_bono_nombre,ultimo_bono_fecha,servicio_slug,tipo,centro_id)
    VALUES(NEW.client_id,NULL,NEW.fecha,0,1,false,'Prueba',NEW.fecha,v_servicio,'prueba',NEW.centro_id);
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_close_completed_first_trial_bono AFTER INSERT OR UPDATE ON public.sessions
FOR EACH ROW EXECUTE FUNCTION public.close_completed_first_trial_bono();