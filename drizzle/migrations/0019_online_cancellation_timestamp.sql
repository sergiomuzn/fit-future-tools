ALTER TABLE public.sessions ADD COLUMN cancelada_online_at timestamptz;
COMMENT ON COLUMN public.sessions.cancelada_online_at IS 'Exact time of client-initiated online cancellation; null for historical cancellations without a recorded timestamp';
CREATE FUNCTION public.preserve_online_cancellation_timestamp() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.cancelada_online_at IS NOT NULL THEN
    NEW.cancelada_online_at := OLD.cancelada_online_at;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.preserve_online_cancellation_timestamp() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_preserve_online_cancellation_timestamp BEFORE UPDATE ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.preserve_online_cancellation_timestamp();