import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { portalVisibleClasses } from "./client-portal-types";
import type {
  BonoTipoCliente,
  ClaseGrupal,
  PortalProfile,
  ResumenCliente,
  SesionPersonal,
} from "./client-portal-types";

const bonoTipoSchema = z.enum(["grupal_directo", "wellhub", "claspass"]);

export const validateInvitation = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ code: z.string().trim().min(4).max(64) }).parse(d))
  .handler(async ({ data }) => {
    const { checkInvitation } = await import("./invitations.server");
    return checkInvitation(data.code);
  });

export const registerFromInvitation = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        code: z.string().trim().min(4).max(64),
        nombre: z.string().trim().min(2).max(80),
        apellido: z.string().trim().min(2).max(80),
        telefono: z.string().trim().max(30).optional(),
        fechaNacimiento: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        sexo: z.enum(["hombre", "mujer"]).optional(),
        email: z.string().trim().email().max(255),
        password: z.string().min(8).max(128),
        bonoTipo: bonoTipoSchema.optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { acceptInvitation } = await import("./invitations.server");
    return acceptInvitation(
      data as {
        code: string;
        nombre: string;
        apellido: string;
        telefono?: string;
        fechaNacimiento?: string;
        sexo?: "hombre" | "mujer";
        email: string;
        password: string;
        bonoTipo?: BonoTipoCliente;
      },
    );
  });

export const getMyPortalProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PortalProfile | null> => {
    const { getPortalProfile } = await import("./client-portal.server");
    return getPortalProfile(context.userId);
  });

export const resendVerificationEmail = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z
      .object({
        email: z.string().trim().email().max(255),
        redirectTo: z.string().trim().url().max(500),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const { sendSignupVerification } = await import("./invitations.server");
    return sendSignupVerification(data.email, data.redirectTo);
  });

export const listClases = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ClaseGrupal[]> => {
    const { getPortalProfile, listUpcomingClasses } = await import("./client-portal.server");
    const profile = await getPortalProfile(context.userId);
    if (!profile) throw new Error("Cuenta de cliente no activa");
    const clases = await listUpcomingClasses(context.userId);
    // Personal-only clients still see queues explicitly assigned by the centre,
    // without gaining access to the general group-class catalogue.
    return portalVisibleClasses(clases, profile.acceso);
  });

export const listSesionesPersonales = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SesionPersonal[]> => {
    const { getPortalProfile, listMyPersonalSessions } = await import("./client-portal.server");
    const profile = await getPortalProfile(context.userId);
    if (!profile) throw new Error("Cuenta de cliente no activa");
    return listMyPersonalSessions(context.userId);
  });

export const reservarClase = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ key: z.string().min(3).max(200) }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; mensaje?: string }> => {
    const { bookClassForUser } = await import("./client-portal.server");
    try {
      await bookClassForUser(context.userId, data.key);
      return { ok: true };
    } catch (e) {
      return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo reservar la plaza" };
    }
  });

export const cancelarReserva = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ sessionId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { cancelBookingForUser } = await import("./client-portal.server");
    await cancelBookingForUser(context.userId, data.sessionId);
    return { ok: true as const };
  });

export const getMiResumen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ResumenCliente> => {
    const { getClientSummary } = await import("./client-portal.server");
    return getClientSummary(context.userId);
  });
export const getPortalPreferencias = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ clienteVeCanceladas: boolean; canceladasNCSumanTotal: boolean; colaActiva: boolean }> => {
    const { getPortalPrefs } = await import("./client-portal.server");
    return getPortalPrefs(context.userId);
  });

export const listHuecos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ slugs: z.array(z.string().max(64)).max(20) }).parse(d))
  .handler(async ({ data, context }) => {
    const { getPortalProfile, listHuecosDisponibles } = await import("./client-portal.server");
    const profile = await getPortalProfile(context.userId);
    if (!profile) throw new Error("Cuenta de cliente no activa");
    return listHuecosDisponibles(data.slugs, context.userId);
  });

export const getAvisosCancelacionCliente = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getAvisosCancelacion } = await import("./client-portal.server");
    return getAvisosCancelacion(context.userId);
  });

export const ocultarAvisoCancelacion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ servicioSlug: z.string().min(1).max(64), cancelacionMin: z.number().int().min(0) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { saveAvisoCancelacion } = await import("./client-portal.server");
    await saveAvisoCancelacion(context.userId, data.servicioSlug, data.cancelacionMin);
    return { ok: true as const };
  });

export const restablecerAvisosCancelacion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { resetAvisosCancelacion } = await import("./client-portal.server");
    await resetAvisosCancelacion(context.userId);
    return { ok: true as const };
  });
