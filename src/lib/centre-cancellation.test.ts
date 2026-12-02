import { describe, it } from "node:test";
import { strictEqual } from "node:assert";
import { cancellationNotice, cancellationNotificationType, requiresDeletionReason, validCancellationReason, withCancellationReason } from "./centre-cancellation";

const online = { client_id: "client", booked_by_user_id: "user", booking_tipo: "app", estado: "reservada", por_confirmar: false };
describe("centre cancellation reasons", () => {
  it("requires a reason for a confirmed online reservation", () => strictEqual(requiresDeletionReason([online]), true));
  it("does not request reasons for manually assigned clients", () => strictEqual(requiresDeletionReason([{ ...online, booking_tipo: "centro" }]), false));
  it("requires deletion reasons for pending online bookings", () => strictEqual(requiresDeletionReason([{ ...online, por_confirmar: true }]), true));
  it("requires deletion reasons for offered queue places", () => strictEqual(requiresDeletionReason([{ ...online, booking_tipo: "cola", por_confirmar: true }]), true));
  it("centre deletion cancels an unconfirmed place instead of denying it", () => strictEqual(cancellationNotificationType(true, "centro"), "reserva_cancelada"));
  it("ordinary pending denial stays a denial", () => strictEqual(cancellationNotificationType(true), "reserva_denegada"));
  it("detects a confirmed online client in a mixed block", () => strictEqual(requiresDeletionReason([{ ...online, booking_tipo: "centro" }, online]), true));
  it("ignores cancelled online reservations", () => strictEqual(requiresDeletionReason([{ ...online, estado: "cancelada" }]), false));
  it("rejects blank justifications", () => { strictEqual(validCancellationReason("   "), false); strictEqual(validCancellationReason("Entrenador enfermo"), true); });
  it("retains the reason in the client notice", () => strictEqual(withCancellationReason("Reserva cancelada", " Entrenador enfermo "), "Reserva cancelada\nMotivo: Entrenador enfermo"));
  it("tells the client the centre handled their own cancellation", () => strictEqual(cancellationNotice("cliente", "EP", "lun").titulo, "Cancelación gestionada por el centro"));
  it("keeps the centre-cancelled notice by default", () => strictEqual(cancellationNotice(undefined, "EP", "lun").titulo, "Reserva cancelada por el centro"));
});