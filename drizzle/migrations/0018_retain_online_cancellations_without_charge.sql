ALTER TABLE public.sessions ADD COLUMN cancelada_online_sin_cargo boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.sessions.cancelada_online_sin_cargo IS 'Permanent no-charge protection for confirmed online bookings cancelled within the configured notice period';
CREATE FUNCTION public.protect_online_cancellation_no_charge() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.cancelada_online_sin_cargo THEN
    NEW.cancelada_online_sin_cargo := true;
  END IF;
  IF NEW.cancelada_online_sin_cargo THEN
    NEW.estado := 'cancelada';
    NEW.no_contabilizar := true;
    NEW.por_confirmar := false;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_online_cancellation_no_charge() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_protect_online_cancellation_no_charge BEFORE INSERT OR UPDATE ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.protect_online_cancellation_no_charge();