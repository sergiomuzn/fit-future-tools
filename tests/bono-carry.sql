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
