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

-- Primera sesión de prueba: nunca toca bonos contratados.
BEGIN;
DO $$
DECLARE v_centro uuid; v_client uuid; v_cat uuid; v_bono uuid; v_s uuid; v_disp int;
BEGIN
  SELECT id INTO v_centro FROM public.centros LIMIT 1;
  INSERT INTO public.clients(nombre, centro_id) VALUES ('Test Prueba Arrastre', v_centro) RETURNING id INTO v_client;
  SELECT id INTO v_cat FROM public.bonos_catalogo WHERE centro_id = v_centro AND tipo <> 'prueba' AND servicio_slug = 'personal' AND sesiones_incluidas > 1 ORDER BY orden LIMIT 1;
  INSERT INTO public.client_bonos(client_id, bono_catalogo_id, fecha_inicio, sesiones_disponibles, sesiones_realizadas, activo, centro_id, servicio_slug, tipo)
    SELECT v_client, v_cat, current_date, 8, 0, true, v_centro, servicio_slug, tipo FROM public.bonos_catalogo WHERE id = v_cat RETURNING id INTO v_bono;
  INSERT INTO public.sessions(client_id, fecha, hora_inicio, hora_fin, estado, tipo, servicio_slug, centro_id)
    SELECT v_client, current_date - 1, '10:00', '11:00', 'realizada', 'prueba', servicio_slug, v_centro FROM public.bonos_catalogo WHERE id = v_cat RETURNING id INTO v_s;
  SELECT sesiones_disponibles INTO v_disp FROM public.client_bonos WHERE id = v_bono;
  IF v_disp <> 8 THEN RAISE EXCEPTION 'prueba restó del bono: %', v_disp; END IF;
  DELETE FROM public.sessions WHERE id = v_s;
  SELECT sesiones_disponibles INTO v_disp FROM public.client_bonos WHERE id = v_bono;
  IF v_disp <> 8 THEN RAISE EXCEPTION 'borrar prueba sumó al bono: %', v_disp; END IF;
  INSERT INTO public.sessions(client_id, fecha, hora_inicio, hora_fin, estado, servicio_slug, centro_id)
    SELECT v_client, current_date, '10:00', '11:00', 'realizada', servicio_slug, v_centro FROM public.bonos_catalogo WHERE id = v_cat;
  SELECT sesiones_disponibles INTO v_disp FROM public.client_bonos WHERE id = v_bono;
  IF v_disp <> 7 THEN RAISE EXCEPTION 'sesión normal no restó: %', v_disp; END IF;
  RAISE NOTICE 'prueba OK';
END $$;
ROLLBACK;

-- Varias facturas con saldo pendiente: acumulación sucesiva y servicio aislado.
DO $tests$
DECLARE
  c uuid; cl uuid := gen_random_uuid(); cat uuid := gen_random_uuid(); other_cat uuid := gen_random_uuid();
  slug text; other_slug text; previous uuid; latest uuid; balance integer; mode integer; d date;
BEGIN
  SELECT id INTO c FROM public.centros ORDER BY created_at LIMIT 1;
  SELECT servicio_slug INTO slug FROM public.bonos_catalogo WHERE centro_id=c AND tipo<>'prueba' ORDER BY orden LIMIT 1;
  SELECT servicio_slug INTO other_slug FROM public.bonos_catalogo WHERE centro_id=c AND tipo<>'prueba' AND servicio_slug<>slug ORDER BY orden LIMIT 1;
  IF c IS NULL OR slug IS NULL OR other_slug IS NULL THEN RAISE EXCEPTION 'Two services required for multi-invoice regression'; END IF;
  BEGIN
    INSERT INTO public.clients(id,nombre,centro_id) VALUES(cl,'TEST multi invoice carry rollback',c);
    INSERT INTO public.bonos_catalogo(id,tipo,nombre,sesiones_incluidas,precio,orden,servicio_slug,centro_id) VALUES
      (cat,'individual','TEST carry eight',8,0,9999,slug,c),
      (other_cat,'individual','TEST other service',8,0,9999,other_slug,c);
    FOR mode IN 1..3 LOOP
      INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,centro_id)
        VALUES(cl,other_cat,'2030-01-01',5,0,true,c);
      INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,centro_id)
        VALUES(cl,cat,'2030-01-01',3,0,true,c) RETURNING id INTO previous;
      d := '2030-02-01';
      IF mode=3 THEN
        INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id) VALUES
          (cl,cat,d,0,NULL,c),(cl,cat,d,0,4,c),(cl,cat,d,0,1,c);
      ELSE
        INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,centro_id) VALUES(cl,cat,d,0,c);
        SELECT id,sesiones_disponibles INTO latest,balance FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND activo;
        IF balance IS DISTINCT FROM 11 THEN RAISE EXCEPTION 'first invoice expected 3+8=11, got %',balance; END IF;
        IF EXISTS(SELECT 1 FROM public.client_bonos WHERE id=previous AND (activo OR sesiones_disponibles<>3)) THEN RAISE EXCEPTION 'first closed balance changed'; END IF;
        previous := latest;
        IF mode=2 THEN d := d+1; END IF;
        INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id) VALUES(cl,cat,d,0,4,c);
        SELECT id,sesiones_disponibles INTO latest,balance FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND activo;
        IF balance IS DISTINCT FROM 15 THEN RAISE EXCEPTION 'second invoice expected 11+4=15, got %',balance; END IF;
        IF EXISTS(SELECT 1 FROM public.client_bonos WHERE id=previous AND (activo OR sesiones_disponibles<>11)) THEN RAISE EXCEPTION 'second closed balance changed'; END IF;
        IF mode=2 THEN d := d+1; END IF;
        INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id) VALUES(cl,cat,d,0,1,c);
      END IF;
      SELECT id,sesiones_disponibles INTO latest,balance FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND activo;
      IF balance IS DISTINCT FROM 16 THEN RAISE EXCEPTION 'three invoices expected 3+8+4+1=16, got % (mode %)',balance,mode; END IF;
      IF (SELECT count(*) FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND activo)<>1 THEN RAISE EXCEPTION 'multiple active bonos'; END IF;
      IF (SELECT count(*) FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND NOT activo)<>3 THEN RAISE EXCEPTION 'closed history missing'; END IF;
      INSERT INTO public.sessions(client_id,fecha,hora_inicio,hora_fin,estado,servicio_slug,centro_id)
        VALUES(cl,d,'10:00','11:00','realizada',slug,c);
      SELECT sesiones_disponibles INTO balance FROM public.client_bonos WHERE id=latest;
      IF balance IS DISTINCT FROM 15 THEN RAISE EXCEPTION 'ordinary session expected 16-1=15, got %',balance; END IF;
      INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,centro_id) VALUES(cl,cat,d+1,0,c);
      SELECT sesiones_disponibles INTO balance FROM public.client_bonos WHERE client_id=cl AND servicio_slug=slug AND activo;
      IF balance IS DISTINCT FROM 23 THEN RAISE EXCEPTION 'renewal after attendance expected 15+8=23, got %',balance; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.client_bonos WHERE client_id=cl AND servicio_slug=other_slug AND activo AND sesiones_disponibles=5) THEN RAISE EXCEPTION 'other service affected'; END IF;
      -- Isolate each scenario with a new client; the enclosing block rolls all fixtures back.
      cl := gen_random_uuid();
      INSERT INTO public.clients(id,nombre,centro_id) VALUES(cl,'TEST multi invoice carry rollback',c);
    END LOOP;
    RAISE EXCEPTION USING ERRCODE='ZT001',MESSAGE='rollback multi invoice fixtures';
  EXCEPTION WHEN SQLSTATE 'ZT001' THEN
    RAISE NOTICE 'PASS multiple invoices: same date, different dates, bulk insert; 3+8+4+1=16; attendance and renewal 16-1+8=23; service isolation';
  END;
  IF EXISTS(SELECT 1 FROM public.bonos_catalogo WHERE id IN (cat,other_cat)) THEN RAISE EXCEPTION 'Multi-invoice fixtures leaked'; END IF;
END;
$tests$;
