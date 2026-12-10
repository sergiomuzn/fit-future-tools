<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Format every user-visible date through `formatDateShort` as `dd/mm/yy`; keep ISO only for storage, inputs, queries, and comparisons so presentation stays consistent without changing date semantics.
- Render statistical line and bar labels in a final chart overlay with collision spacing and series colors, preserving historical label frequency; keep label presentation independent of statistical accounting.
- Position bar totals above each independent bar or actual stack using rendered geometry; resolve text collisions upwards only, because line-label spacing can push totals inside bars.
- Stacked statistical bars must always read largest at the bottom to smallest at the top; resolve that ordering per bar with generic rank slots while keeping real series names for legend, tooltip and accessible labels, because a chart can only carry one fixed series order.
- Trainer shift/weekday month comparisons retain explicit trainer ownership and variant metadata in a pure presentation aggregator to avoid cross-trainer summation and preserve trainer colors.
- Trainer shift history uses a pure presentation aggregator with paired shift rows per trainer, sorted by combined period totals, so selections never collapse trainer ownership.
- Draw statistical mean lines before data series and place collision-spaced mean values in a dedicated left margin using the corresponding series color, so averages never cover data.
- Propagated slot instances are unique per (service_slot_id, fecha), never merged by service+time; bookings are distributed across same-time instances via asignarReservasAHuecos (trainer match first) — two template slots at the same hour are distinct sessions.
- Agenda cancellation visibility uses explicit slot-instance identity after recurrence grouping; manual sessions never merge by time, service or trainer, so independent cancellations remain accessible.
- A rebooking into a cancelled manual Agenda session stores reemplaza_session_id pointing at the cancelled row; only that explicit link (or an equal slot_instance_id) hides a cancellation, so same-time independent sessions never merge.
- Self-booking styling and single-place cancellation visibility use booking origin and exact slot/group queue identity; visibility never deletes cancellation rows, preserving accounting.
- Agenda visibility returns all eligible members of visible booking blocks, active representative first; presentation grouping must not discard individual active slot bookings.
- Monthly session totals use a pure accounting predicate and paginated raw session rows, separate from Agenda visibility and attendance filters, so hidden cancellations and empty performed sessions remain countable without altering other metrics.
- Trainer assignment queries use the active cache key, full lookup queries use the all cache key, and database-triggered activity history drives period eligibility; this prevents cache contamination and preserves historical statistics without inventing pre-history.
- Table searches use `filterByMatch` (literal matches first, fuzzy fallback only when none exist); composite bono searches restrict fuzzy fallback to client names so totals and filters are not broadened by unrelated fields. Selection pickers retain `rankByMatch` suggestions.
- Session-menu client removal clears the last manual assignment or deletes a booking row when its slot/group survives, without changing estado; use the shared removal policy to preserve empty manual sessions.
- Session menus use the shared pending-confirmation policy and explicit self-booking origin, not confirmation status, to control marking a booking pending.
- Expandable searches keep nonempty text and filtering after outside clicks or Escape; clear only explicitly or when leaving the section/tab, so filtered result actions keep their original target.
- Use opt-in `enterToSave` for editable dialogs; pickers consume selection Enter first, nested dialogs own their events, and destructive actions remain explicit.
- Session client balances pass the editor's selected service through ClientPicker and select the latest active bono for that exact service using shared cache keys; keep this display separate from booking and accounting mutations.
- Scope session balance visibility in the shared balance component using centre behavior settings; null service selection means all for backward compatibility, while an empty list means none.
- Session writes commit returned rows to date/range Agenda caches by exact ID, refresh both cache families in the background, and pause daily polling during panel writes; this avoids a second-read delay without changing booking or accounting workflows.
- Derive session presentation with the shared automatic-state/block-summary helpers and explicit slot/recurrence identities; cancellation persists only the affected client row so mixed blocks retain active state and independent accounting.
- Keep unsaved client cancellations in a shared draft model until Save; serialize them as individual cancelled rows in the exact block so cancellation never becomes mere removal.
- Use shared session-places presentation for reserved/service-capacity counters in Agenda and session editors, counting clients only within the exact block and excluding queue, empty and cancelled rows, so opening a session cannot change the indicator.

- Session editors stage all field, membership, cancellation and accounting edits locally until Save; only explicit session deletion is immediate, so closing an editor cannot persist partial configuration.
- Cancellation notes live in each client's session incidence and in the local cancellation draft until Save; shared session edits must preserve them so mixed-block history and client calendars retain the correct note.
- Partition notes with sessionNotePresentation/sessionSharedNote; cancellation incidences belong to Cancelados, never common notes. Use sessionIncidenceEdits to prevent copying them to future sessions.
- Snapshot panel reservations until reopen; preserve empty picker rows so cache refreshes never duplicate or move draft clients.
- Derive Agenda protagonists and badge counts from sessionProtagonistPresentation, carrying queue order from created_at/id queries through agendaQueuePresentationMembers, so all calendar views share display priority without altering booking or accounting.
- Choose the session-menu opening tab through sessionInitialTab using reserved client counts and exact normalized queue identity; apply late queue reads only before manual tab selection so refreshes never redirect an open editor.
- Initialize SessionDialog attendee pickers once per opening from exact editor members via sessionClientPickerDraft, independent of stored occupancy/recurrence, and block Save until initialized; portal multi-place bookings may store occupancy 1 and must not be mistaken for removed clients.
- Trainer and centre session totals collapse each shared class (slot, manual group block or group/date/time) into one unit via trainerSessionUnits; client bono debits and billing stay per attendee.

- Retain confirmed online cancellations in their exact session row; persist immutable cancelada_online_sin_cargo with a BEFORE trigger enforcing cancellation and No contabilizar, and exclude this flag from all training counters regardless of cancellation mode, so later edits cannot charge timely cancellations.
- Display queue offers in both session editors with shared QueueOfferStatus using stored expira_at and read-only refresh; countdowns must never reset deadlines or change queue priority.

- Store client online cancellation time in cancelada_online_at, preserve it on subsequent updates, and display through OnlineCancellationTime in both session editors; never infer historical cancellation time from updated_at or copy it to free placeholders.
- Identify historical trial bonos with bonoHistoryIsTrial using catalog type or an exact client/date/service trial session for uncatalogued rows, never current client trial status; presentation must not change balances.
