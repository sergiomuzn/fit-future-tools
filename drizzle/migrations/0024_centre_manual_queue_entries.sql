ALTER TABLE public.reserva_cola ALTER COLUMN user_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reserva_cola_activa_cliente
  ON public.reserva_cola (clave, client_id)
  WHERE estado IN ('en_cola', 'ofrecida');

-- Manual Agenda sessions anchor their queue on a session row ('sesion|<id>').
-- Keep that queue attached when the anchor moves or is deleted.
CREATE OR REPLACE FUNCTION public.sync_manual_session_queue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
  v_next uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.fecha IS DISTINCT FROM OLD.fecha
       OR NEW.hora_inicio IS DISTINCT FROM OLD.hora_inicio
       OR NEW.hora_fin IS DISTINCT FROM OLD.hora_fin
       OR NEW.servicio_slug IS DISTINCT FROM OLD.servicio_slug THEN
      UPDATE public.reserva_cola
         SET fecha = NEW.fecha, hora_inicio = NEW.hora_inicio, hora_fin = NEW.hora_fin,
             servicio_slug = NEW.servicio_slug
       WHERE centro_id = NEW.centro_id
         AND clave = 'sesion|' || NEW.id::text
         AND estado IN ('en_cola', 'ofrecida');
    END IF;
    RETURN NEW;
  END IF;

  v_key := 'sesion|' || OLD.id::text;
  IF NOT EXISTS (
    SELECT 1 FROM public.reserva_cola
     WHERE centro_id = OLD.centro_id AND clave = v_key AND estado IN ('en_cola', 'ofrecida')
  ) THEN
    RETURN OLD;
  END IF;

  -- Another row of the same exact block keeps the queue alive.
  SELECT s.id INTO v_next
    FROM public.sessions s
   WHERE s.centro_id = OLD.centro_id
     AND s.id <> OLD.id
     AND (
       s.reemplaza_session_id = OLD.id
       OR s.id = OLD.reemplaza_session_id
       OR (OLD.ocupacion = 2 AND OLD.recurrencia_id IS NOT NULL
           AND s.ocupacion = 2 AND s.recurrencia_id = OLD.recurrencia_id
           AND s.fecha = OLD.fecha AND s.hora_inicio = OLD.hora_inicio AND s.hora_fin = OLD.hora_fin)
     )
   ORDER BY (s.estado <> 'cancelada') DESC, s.created_at, s.id
   LIMIT 1;

  IF v_next IS NOT NULL THEN
    UPDATE public.reserva_cola
       SET clave = 'sesion|' || v_next::text
     WHERE centro_id = OLD.centro_id AND clave = v_key AND estado IN ('en_cola', 'ofrecida');
    RETURN OLD;
  END IF;

  -- The session is gone: withdraw its queue and tell clients who use the app.
  DELETE FROM public.notificaciones n
   USING public.reserva_cola q
   WHERE n.session_id = q.id AND q.centro_id = OLD.centro_id AND q.clave = v_key
     AND q.estado IN ('en_cola', 'ofrecida');

  INSERT INTO public.notificaciones (centro_id, user_id, tipo, titulo, mensaje)
  SELECT q.centro_id, q.user_id, 'reserva_cancelada', 'Sesión eliminada por el centro',
         'El centro ha eliminado la sesión del ' || to_char(q.fecha, 'DD/MM/YY') || ' a las '
           || to_char(q.hora_inicio, 'HH24:MI') || ' en la que estabas en cola'
    FROM public.reserva_cola q
   WHERE q.centro_id = OLD.centro_id AND q.clave = v_key
     AND q.estado IN ('en_cola', 'ofrecida') AND q.user_id IS NOT NULL;

  UPDATE public.reserva_cola
     SET estado = 'cancelada', expira_at = NULL
   WHERE centro_id = OLD.centro_id AND clave = v_key AND estado IN ('en_cola', 'ofrecida');

  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_manual_session_queue() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_manual_queue_on_session_delete ON public.sessions;
CREATE TRIGGER trg_manual_queue_on_session_delete
  BEFORE DELETE ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sync_manual_session_queue();

DROP TRIGGER IF EXISTS trg_manual_queue_on_session_move ON public.sessions;
CREATE TRIGGER trg_manual_queue_on_session_move
  AFTER UPDATE OF fecha, hora_inicio, hora_fin, servicio_slug ON public.sessions
  FOR EACH ROW EXECUTE FUNCTION public.sync_manual_session_queue();