import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** El cliente se apunta a la cola de una sesión completa. */
export const apuntarseCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ clave: z.string().min(3).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const { apuntarseEnCola } = await import("./cola-espera.server");
    return apuntarseEnCola(context.userId, data.clave);
  });

/** El cliente sale de la cola. */
export const salirCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ clave: z.string().min(3).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const { salirDeCola } = await import("./cola-espera.server");
    await salirDeCola(context.userId, data.clave);
    return { ok: true as const };
  });

/** El cliente confirma o rechaza la plaza ofrecida. */
export const responderCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ colaId: z.string().uuid(), accion: z.enum(["aceptar", "rechazar"]) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { responderOferta } = await import("./cola-espera.server");
    return responderOferta(context.userId, data.colaId, data.accion);
  });

/** Ofertas de plaza vivas del cliente (para el buzón). */
export const listMisOfertasCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { misOfertasCola } = await import("./cola-espera.server");
    return misOfertasCola(context.userId);
  });

async function requireCentreStaff(context: { supabase: any; userId: string }): Promise<string> {
  const [{ data: admin }, { data: trainer }] = await Promise.all([
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "admin" }),
    context.supabase.rpc("has_role", { _user_id: context.userId, _role: "entrenador" }),
  ]);
  if (!admin && !trainer) throw new Error("Sin permiso");
  const { getCentroIdForUser } = await import("./centro-scope.server");
  return getCentroIdForUser(context.userId);
}

/** El centro apunta a un cliente a la cola de una sesión (propagada, grupal o manual). */
export const centroApuntarCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        clave: z.string().min(3).max(200).nullish(),
        sessionId: z.string().uuid().nullish(),
        clientId: z.string().uuid(),
      })
      .refine((v) => !!v.clave || !!v.sessionId, "Falta la sesión")
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const centroId = await requireCentreStaff(context);
    const { centroApuntarEnCola } = await import("./cola-espera.server");
    return centroApuntarEnCola(centroId, data);
  });

/** El centro retira a un cliente de la cola. */
export const centroQuitarCola = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ colaId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const centroId = await requireCentreStaff(context);
    const { centroQuitarDeCola } = await import("./cola-espera.server");
    await centroQuitarDeCola(centroId, data.colaId);
    return { ok: true as const };
  });
