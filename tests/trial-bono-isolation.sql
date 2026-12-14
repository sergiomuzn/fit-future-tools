-- Real triggers, eight combinations, every fixture rolls back via a caught sentinel.
DO $tests$
DECLARE
 c uuid; slug text; cl uuid; pack uuid; trialcat uuid; trial uuid; invoice uuid;
 s uuid; saldo int; paid boolean; placeholder boolean; purchased_first boolean;
BEGIN
 SELECT id INTO c FROM public.centros ORDER BY created_at LIMIT 1;
 SELECT sv.slug INTO slug FROM public.servicios sv WHERE sv.centro_id=c ORDER BY sv.orden LIMIT 1;
 IF c IS NULL OR slug IS NULL THEN RAISE EXCEPTION 'Fixture needs centre and service'; END IF;
 FOREACH paid IN ARRAY ARRAY[false,true] LOOP
 FOREACH placeholder IN ARRAY ARRAY[false,true] LOOP
 FOREACH purchased_first IN ARRAY ARRAY[false,true] LOOP
 cl:=gen_random_uuid(); pack:=gen_random_uuid(); trialcat:=gen_random_uuid();
 BEGIN
  INSERT INTO public.clients(id,nombre,centro_id) VALUES(cl,'TEST trial isolation rollback',c);
  INSERT INTO public.bonos_catalogo(id,tipo,nombre,sesiones_incluidas,precio,orden,servicio_slug,centro_id)
  VALUES(pack,'individual','TEST 8',8,0,9999,slug,c),(trialcat,'prueba','TEST prueba',1,0,9998,slug,c);
  IF placeholder THEN
   INSERT INTO public.client_bonos(client_id,bono_catalogo_id,fecha_inicio,sesiones_disponibles,sesiones_realizadas,activo,centro_id)
   VALUES(cl,trialcat,'2030-01-01',1,0,true,c);
  END IF;
  IF paid THEN
   INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
   VALUES(cl,trialcat,'2030-01-01',0,1,c) RETURNING id INTO invoice;
  END IF;
  IF purchased_first THEN
   INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
   VALUES(cl,pack,'2030-02-01',0,8,c);
  END IF;
  INSERT INTO public.sessions(client_id,fecha,hora_inicio,hora_fin,estado,tipo,servicio_slug,centro_id)
  VALUES(cl,'2030-01-01','10:00','11:00','reservada','prueba',slug,c) RETURNING id INTO s;
  UPDATE public.sessions SET estado='realizada' WHERE id=s;
  IF (SELECT count(*) FROM public.client_bonos WHERE client_id=cl AND tipo='prueba' AND NOT activo AND sesiones_realizadas=1 AND sesiones_disponibles=0)<>1 THEN
   RAISE EXCEPTION 'Trial must close as exactly one consumed, zero remaining (paid %, placeholder %, purchased first %)',paid,placeholder,purchased_first;
  END IF;
  IF NOT purchased_first THEN
   IF EXISTS(SELECT 1 FROM public.client_bonos WHERE client_id=cl AND tipo<>'prueba') THEN RAISE EXCEPTION 'Unpaid trial created debt'; END IF;
   INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
   VALUES(cl,pack,'2030-02-01',0,8,c);
  END IF;
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Trial carried debt or credit to contract: %',saldo; END IF;
  UPDATE public.sessions SET incidencia='changed',fecha='2030-01-02',no_contabilizar=true WHERE id=s;
  UPDATE public.sessions SET no_contabilizar=false WHERE id=s;
  IF paid THEN
   UPDATE public.invoices SET fecha='2030-01-02',sesiones_override=2 WHERE id=invoice;
   DELETE FROM public.invoices WHERE id=invoice;
  END IF;
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Editing trial or invoice changed contract: %',saldo; END IF;
  UPDATE public.sessions SET estado='cancelada',no_contabilizar=true WHERE id=s;
  UPDATE public.sessions SET estado='realizada',no_contabilizar=false WHERE id=s;
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Trial cancellation/restoration changed contract: %',saldo; END IF;
  DELETE FROM public.sessions WHERE id=s;
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 8 THEN RAISE EXCEPTION 'Deleting trial restored contract: %',saldo; END IF;
  INSERT INTO public.sessions(client_id,fecha,hora_inicio,hora_fin,estado,servicio_slug,centro_id)
  VALUES(cl,'2030-02-02','10:00','11:00','realizada',slug,c);
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 7 THEN RAISE EXCEPTION 'Normal session must debit one: %',saldo; END IF;
  INSERT INTO public.invoices(client_id,bono_catalogo_id,fecha,precio_cobrado,sesiones_override,centro_id)
  VALUES(cl,pack,'2030-03-01',0,8,c);
  SELECT sesiones_disponibles INTO saldo FROM public.client_bonos WHERE client_id=cl AND activo AND bono_catalogo_id=pack;
  IF saldo IS DISTINCT FROM 15 THEN RAISE EXCEPTION 'Renewal must carry only ordinary 7+8: %',saldo; END IF;
  RAISE EXCEPTION USING ERRCODE='ZT001',MESSAGE='rollback fixtures';
 EXCEPTION WHEN SQLSTATE 'ZT001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.clients WHERE id=cl) THEN RAISE EXCEPTION 'Fixtures leaked'; END IF;
 END LOOP; END LOOP; END LOOP;
END $tests$;
