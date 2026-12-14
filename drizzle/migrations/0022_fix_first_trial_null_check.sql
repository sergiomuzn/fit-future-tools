CREATE OR REPLACE FUNCTION public.session_is_first_trial(p_id uuid, p_client uuid, p_tipo text, p_estado text, p_fecha date, p_hora time, p_servicio text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT COALESCE(p_client IS NOT NULL
    AND (COALESCE(p_tipo, '') = 'prueba' OR COALESCE(p_estado, '') = 'prueba')
    AND NOT EXISTS (
      SELECT 1 FROM public.sessions s
      WHERE s.client_id = p_client
        AND s.id <> p_id
        AND (s.tipo = 'prueba' OR s.estado = 'prueba')
        AND s.estado <> 'cancelada'
        AND public.session_servicio_slug(s.group_id, s.ocupacion, s.servicio_slug, s.centro_id) IS NOT DISTINCT FROM p_servicio
        AND (s.fecha, s.hora_inicio, s.id) < (p_fecha, p_hora, p_id)
    ), false)
$$;