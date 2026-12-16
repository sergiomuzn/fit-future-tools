/**
 * Who may cancel a booking from the client app: the client who made it, or the
 * client the centre assigned to it. Finished or already cancelled rows never qualify.
 */
export function clientCanCancelBooking(
  row: { client_id: string | null; booked_by_user_id: string | null; estado: string },
  userId: string,
  clientId: string | null,
): boolean {
  if (row.estado === "cancelada" || row.estado === "realizada") return false;
  if (row.booked_by_user_id === userId) return true;
  return !!clientId && row.client_id === clientId;
}
