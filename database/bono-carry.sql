CREATE OR REPLACE FUNCTION public.revert_invoice_row(p_client uuid, p_bono_cat uuid, p_fecha date, p_sesiones_override integer)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.client_bonos%ROWTYPE;
  v_tipo text;
  v_added int;
  v_prev uuid;
  v_leftover int;
  v_servicio text;
BEGIN
  SELECT tipo INTO v_tipo FROM public.bonos_catalogo WHERE id = p_bono_cat;
  IF v_tipo = 'prueba' THEN RETURN; END IF;

  SELECT * INTO v_target FROM public.client_bonos
    WHERE client_id = p_client
      AND bono_catalogo_id IS NOT DISTINCT FROM p_bono_cat
      AND fecha_inicio = p_fecha
    ORDER BY created_at DESC LIMIT 1;

  IF v_target.id IS NULL THEN RETURN; END IF;

  SELECT COALESCE(sesiones_incluidas, 0) INTO v_added
    FROM public.bonos_catalogo WHERE id = p_bono_cat;
  v_added := COALESCE(p_sesiones_override, v_added, 0);

  v_leftover := v_target.sesiones_disponibles - v_added;
  v_servicio := v_target.servicio_slug;

  IF COALESCE(v_target.sesiones_realizadas, 0) > 0 THEN
    -- El cliente ya ha usado este bono: solo restamos las sesiones que aportó la factura.
    UPDATE public.client_bonos
    SET sesiones_disponibles = sesiones_disponibles - v_added
    WHERE id = v_target.id;
    RETURN;
  END IF;

  -- Sin sesiones realizadas: eliminamos el bono y devolvemos el sobrante al bono anterior.
  DELETE FROM public.client_bonos WHERE id = v_target.id;

  SELECT id INTO v_prev
  FROM public.client_bonos
  WHERE client_id = p_client
    AND activo = false
    AND servicio_slug IS NOT DISTINCT FROM v_servicio
    AND COALESCE(tipo, '') <> 'prueba'
    AND created_at <= v_target.created_at
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_prev IS NOT NULL THEN
    UPDATE public.client_bonos
    SET activo = true,
        sesiones_disponibles = v_leftover
    WHERE id = v_prev;
  END IF;
END $function$;

-- Retain the existing signature for callers without an invoice override.
CREATE OR REPLACE FUNCTION public.revert_invoice_row(p_client uuid, p_bono_cat uuid, p_fecha date)
RETURNS void LANGUAGE sql SET search_path TO 'public' AS $function$
  SELECT public.revert_invoice_row(p_client, p_bono_cat, p_fecha, NULL::integer);
$function$;

CREATE OR REPLACE FUNCTION public.reapply_invoice_on_update()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.bono_catalogo_id IS DISTINCT FROM OLD.bono_catalogo_id
     OR NEW.fecha IS DISTINCT FROM OLD.fecha
     OR NEW.sesiones_override IS DISTINCT FROM OLD.sesiones_override THEN
    IF OLD.client_id IS NOT NULL THEN
      PERFORM public.revert_invoice_row(OLD.client_id, OLD.bono_catalogo_id, OLD.fecha, OLD.sesiones_override);
      PERFORM public.sync_client_fecha_inicio(OLD.client_id);
    END IF;
    IF NEW.client_id IS NOT NULL THEN
      PERFORM public.apply_invoice_row(NEW.client_id, NEW.bono_catalogo_id, NEW.fecha, NEW.sesiones_override);
      IF NEW.client_id IS DISTINCT FROM OLD.client_id THEN
        PERFORM public.sync_client_fecha_inicio(NEW.client_id);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.revert_invoice_bono()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.revert_invoice_row(OLD.client_id, OLD.bono_catalogo_id, OLD.fecha, OLD.sesiones_override);
  PERFORM public.sync_client_fecha_inicio(OLD.client_id);
  RETURN OLD;
END $function$;
-- Regression tests against real invoice/bono triggers. All fixtures roll back.
DO $tests$
DECLARE
  v_centro uuid;
  v_client uuid := gen_random_uuid();
  v_cat uuid := gen_random_uuid();
  v_prev uuid;
  v_invoice uuid;
  v_saldo integer;
  v_initial integer;
  v_slug text;
BEGIN
  SELECT id INTO v_centro FROM public.centros ORDER BY created_at LIMIT 1;
  SELECT slug INTO v_slug FROM public.servicios WHERE centro_id=v_centro ORDER BY orden LIMIT 1;
  IF v_centro IS NULL OR v_slug IS NULL THEN RAISE EXCEPTION 'Regression fixture requires a centre and service'; END IF;
  BEGIN
    INSERT INTO public.clients(id, nombre, centro_id) VALUES(v_client, 'TEST bono carry rollback', v_centro);
    INSERT INTO public.bonos_catalogo(id,tipo,nombre,sesiones_incluidas,precio,orden,servicio_slug,centro_id)
      VALUES(v_cat,'individual','TEST 8 rollback',8,0,9999,v_slug,v_centro);
    FOREACH v_initial IN ARRAY ARRAY[-1,3] LOOP
      INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,centro_id)
        VALUES(v_client,v_cat,'2030-01-01',v_initial,0,true,v_centro) RETURNING id INTO v_prev;
      INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
        VALUES(v_client,v_cat,'2030-02-01',0,8,v_centro) RETURNING id INTO v_invoice;
      SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE client_id=v_client AND activo;
      IF v_saldo IS DISTINCT FROM v_initial+8 THEN RAISE EXCEPTION 'renewal: expected %, got %',v_initial+8,v_saldo; END IF;
      IF EXISTS(SELECT 1 FROM public.client_bonos WHERE id=v_prev AND activo) THEN RAISE EXCEPTION 'previous must be archived'; END IF;
      UPDATE public.invoices SET fecha='2030-02-02' WHERE id=v_invoice;
      SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE client_id=v_client AND activo;
      IF v_saldo IS DISTINCT FROM v_initial+8 THEN RAISE EXCEPTION 'date edit lost carry: %',v_saldo; END IF;
      UPDATE public.invoices SET sesiones_override=1 WHERE id=v_invoice;
      SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE client_id=v_client AND activo;
      IF v_saldo IS DISTINCT FROM v_initial+1 THEN RAISE EXCEPTION 'override edit: expected %, got %',v_initial+1,v_saldo; END IF;
      UPDATE public.invoices SET sesiones_override=8 WHERE id=v_invoice;
      SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE client_id=v_client AND activo;
      IF v_saldo IS DISTINCT FROM v_initial+8 THEN RAISE EXCEPTION 'repeat override edit lost carry: %',v_saldo; END IF;
      DELETE FROM public.invoices WHERE id=v_invoice;
      SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE id=v_prev AND activo;
      IF v_saldo IS DISTINCT FROM v_initial THEN RAISE EXCEPTION 'invoice delete lost signed carry: %',v_saldo; END IF;
      DELETE FROM public.client_bonos WHERE client_id=v_client;
    END LOOP;
    -- A one-session invoice must reverse one, not the eight in its catalogue.
    INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,centro_id)
      VALUES(v_client,v_cat,'2030-01-01',3,0,true,v_centro) RETURNING id INTO v_prev;
    INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
      VALUES(v_client,v_cat,'2030-02-01',0,1,v_centro) RETURNING id INTO v_invoice;
    UPDATE public.client_bonos SET sesiones_realizadas=1,sesiones_disponibles=3 WHERE client_id=v_client AND activo;
    DELETE FROM public.invoices WHERE id=v_invoice;
    SELECT sesiones_disponibles INTO v_saldo FROM public.client_bonos WHERE client_id=v_client AND activo;
    IF v_saldo IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'used invoice must reverse actual one-session contribution: %',v_saldo; END IF;
    RAISE EXCEPTION USING ERRCODE='ZT001', MESSAGE='rollback regression fixtures';
  EXCEPTION WHEN SQLSTATE 'ZT001' THEN
    RAISE NOTICE 'PASS signed renewal -1+8=7, 3+8=11; date edit, repeated override edits, deletion, actual contribution';
  END;
  IF EXISTS(SELECT 1 FROM public.clients WHERE id=v_client) THEN RAISE EXCEPTION 'Regression fixtures leaked'; END IF;
END;
$tests$;
