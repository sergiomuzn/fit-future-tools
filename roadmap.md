# Tareas

- [x] Seleccionar clientes de cola antes del primer guardado; Guardar crea/actualiza la sesión e incorpora la cola únicamente en la fecha actual. Selección, retirada, cierre sin guardar y Semana comprobados; creación real con reserva y cola verificada y datos temporales eliminados. 360 pruebas pasan.

- [x] Cola manual desde los dos menús de sesión, identidad exacta y sesiones no propagadas privadas: añadir, quitar, indicador, liberar plaza y confirmar desde portal personal comprobados con clientes temporales eliminados. 43 pruebas de identidad, capacidad y visibilidad pasan; correos reales no comprobados.

- [x] Unificar la excepción Gympass de grupos reducidos en Bonos y avisos de sesión: 22 pruebas correctas y bono de Ana Hormaechea verificado como Activo, sin Agotado, con restantes ocultos; sin cambiar saldos. La excepción existente de Agenda se conserva por servicio.

- [x] Comprobar varias facturas con saldo pendiente: mismo día, fechas diferentes y alta conjunta acumulan 3+8+4+1=16; una asistencia y renovación dejan 23. Un único bono activo por servicio, históricos conservados y otro servicio sin cambios; datos temporales revertidos.

- [x] Comprobar aislamiento de la primera prueba: ocho combinaciones con/sin factura y bono provisional, contratación antes/después, edición, cancelación, borrado y renovación pasan con datos revertidos. Corregido el cierre del bono de prueba en 1 consumida, 0 restantes e inactivo, sin cambiar saldos históricos.

- [x] Conservar arrastre positivo/negativo al editar o eliminar facturas usando su aportación real; pruebas SQL de renovación (-1+8=7, 3+8=11), cambio de fecha, cambios repetidos de sesiones y reversión pasan con datos temporales revertidos. Iciar y Fernando mantienen ambas facturas de 1 sesión; recuperadas 4 sesiones de arrastre, actual con 5 y anterior con 4 verificados en su historial del centro.

- [x] Evitar duplicados al repetir semanas en Día, Semana/Mes y huecos propagados por identidad exacta; 60 pruebas correctas y guardado/repetición/ampliación verificados en Día, Semana y Mes con sesiones temporales eliminadas. Huecos propagados comprobados con pruebas, no con guardado real; duplicados previos conservados.

- [x] Registrar fecha/hora inmutable de cancelación online y mostrarla en Cancelados de ambos menús; 8 pruebas correctas y compilación sin errores. Agenda y menú abiertos sin cambiar reservas; no se hizo una cancelación real para verificar el recorrido completo.

- [x] Alinear aviso y temporizador sin segundos a la derecha del cliente en cola; quitar franjas fuera de Reservados en ambos menús. Cliente Preview y Sergio comprobados en ordenador y móvil, sin franjas en Cola/Cancelados ni errores; 25 pruebas correctas, sin modificar reservas ni plazos.

- [x] Mostrar pendiente de confirmar y temporizador por oferta de cola en ambos menús de sesión; 25 pruebas correctas. Cliente Preview del 05/12/26 a las 10:00 verificado en ordenador y móvil, contador descendente y segundo cliente sin temporizador; sin modificar reservas ni plazos. La oferta sin reserva no aparece en Semana/Mes, por lo que allí no se pudo verificar visualmente; el avance de cola conserva su funcionamiento existente.

- [x] Conservar cancelaciones online dentro de plazo y liberar plaza; protección permanente contra contabilización en datos, menús y contadores. 70 pruebas correctas; cancelación temporal real, lectura en Cancelados, Guardar/reabrir y bloqueo frente a edición directa verificados sin descontar bono. Datos temporales eliminados.

- [x] Corregir el guardado desde Semana/Mes de reservas online de varias plazas sin recurrencia: 44 pruebas correctas; guardado real de nota y entrenador, reapertura con ambos clientes y cierre sin guardar verificados con reservas temporales eliminadas, sin avisos de cancelación.

- [x] Abrir el menú en Cola cuando haya clientes esperando y ningún reservado; cola por identidad exacta y cambios manuales de pestaña respetados. 43 pruebas correctas; sesión real de Cliente Preview del 05/12/26 a las 10:00 comprobada al abrir, cambiar pestaña y reabrir, sin modificar reservas.

- [x] Mostrar solo el primero de la cola y contar únicamente a quienes esperan detrás, con orden estable por entrada; 37 pruebas correctas. Sesión real del 05/12/26 a las 10:00 verificada: Cliente Preview protagonista e indicador 1 por Sergio detrás, sin modificar reservas.

- [x] Indicadores de cola/cancelados derivados de protagonistas en día, semana y mes; 34 pruebas correctas. Cliente Preview sin icono redundante en Día e Ilenia con contador de cancelación en Día/Semana verificados sin modificar reservas. La fila de cola de Preview no aparece en Semana/Mes y no se pudo comprobar visualmente allí.

- [x] Descontar reservas y toda la cola activa de las plazas ofertadas; proteger también la reserva, la entrada en cola y las reservas externas; consumir las ofertas tras guardar y ofrecer varias plazas libres por orden.
- [x] Verificar una plaza retenida, entrada en cola detrás de una oferta pendiente, reserva de una plaza sobrante y confirmación con lectura posterior; dos ofertas generadas con dos plazas libres; 32 pruebas correctas. Datos temporales eliminados, sin alterar la reserva real del 05/12/26 a las 09:15.
- [x] Revisar código de Calendario/Mis reservas, listClases/listPropagatedHuecos, reservas de grupos/huecos/proveedores Wellhub-Claspass, entrada/salida/confirmación/rechazo/caducidad de cola, buzón, cancelación cliente/centro, eliminación de huecos, denegación pendiente, cron, propagación y horario de plantillas, y funciones de base de datos de estados/modalidad. El cálculo y las escrituras online fallaban; ahora comparten protección. Los demás conservan su flujo, aforo, permisos, ajustes y contabilidad.

- [x] Corregir el texto y cancelar inmediatamente la reserva online al confirmar, conservando hueco, otros clientes y notas sin guardar; 51 pruebas correctas, flujo real en Día y Semana, aviso leído en el buzón y datos temporales eliminados.
- [x] Revisar Día/Reservas (HuecoPanel), Semana/Mes (SessionDialog), guardado de clientes, notificaciones, portal del cliente, cola y funciones contables: ambos menús corregidos; los demás conservan su flujo, las reservas realizadas/canceladas quedan fuera de la nueva acción y no se cambian permisos ni ajustes.

- [x] Permitir eliminar sesiones con plazas ofrecidas o reservas pendientes, exigir motivo y notificar cancelación por el centro; 41 pruebas correctas, eliminación real de dos sesiones temporales y aviso con motivo leído en el buzón, ofertas retiradas sin avanzar la cola y datos temporales eliminados.

- [x] Corregir la pérdida del vínculo al añadir un cliente a una nota de Reservados sobre una cancelación; guardado y reapertura con cliente temporal registrado verificados en día, semana y mes, sin modificar sesiones reales ya realizadas; 84 pruebas correctas.
- [x] Revisar la misma identidad en notas, menús, bocadillos, reservas online por hueco/grupo, cola, repeticiones, propagación, avisos, barrido automático y funciones de contabilidad: solo los dos editores perdían la identidad; resto revisado sin cambios.

- [x] Guardar las notas de Reservados aparte de las incidencias de cancelación, también sin clientes reservados; corregidos ambos menús, altas nuevas y cancelaciones en borrador, sin cambiar incidencias ya guardadas.
- [x] Mostrar la nota vacía de clientes con color de servicio y contador de cancelados; guardado, reapertura, edición semanal y cierre sin guardar verificados con una sesión temporal eliminada, sin tocar la cancelación de Marta.

- [x] Mostrar notas e incidencias de los protagonistas en orden Reservados → Cola → Cancelados, en Agenda y bocadillos; incidencias de ambos cancelados verificadas en día, semana y mes, sin copiar notas ni modificar datos.
- [x] Recuperar las cancelaciones vinculadas a reservas sustitutas para el indicador; Ilenia/Ana del 01/12/26 a las 19:00 verificada en día y semana, indicador 1 e incidencia oculta. 46 pruebas correctas, sin modificar reservas reales.

- [x] Mostrar nombres de clientes cancelados, nunca sus incidencias, cuando no quedan reservas; priorizar nombres reservados al añadirse otro cliente. Sesión real del 05/12/26 a las 10:30 verificada en día, semana, mes y bocadillo sin modificar datos; 28 pruebas correctas.

- [x] Mostrar el icono de cancelación únicamente cuando también hay clientes reservados o en cola; aplicado en día, semana y mes, 14 pruebas correctas y Paloma comprobada sin modificar datos.

- [x] Separar incidencias de clientes cancelados de las notas de Reservados y del bocadillo; caso real del 27/11/26 a las 16:45 verificado sin modificar datos.

- [x] Añadir franjas por cliente para Prueba, Caducado y Renovar en menús y bocadillos, con explicación al mantener el cursor; 17 pruebas correctas y renovación/caducidad comprobadas con clientes reales, prueba verificada en borrador sin guardar reservas.

- [x] Guardar sesiones con nombre escrito a mano sin cliente registrado: el texto del buscador se guarda como título de la sesión, ocupa plaza y se muestra en Agenda (día/semana/mes), panel e Historial; 4 pruebas nuevas (187 en total) y verificación real en ordenador y teléfono, claro y oscuro, con datos temporales eliminados.

- [x] Exigir justificación al eliminar sesiones con reservas online confirmadas o quitar clientes online; motivo conservado en el aviso, 44 pruebas correctas y retirada guardada/borrado comprobados con reserva temporal eliminada.

- [x] Quitar «Modalidad» del selector Desglose de todas las métricas, conservando la casilla «Desglosar en modalidades» sobre Servicio; 3 pruebas nuevas y selector real comprobado en las 8 métricas, con split de servicio verificado.

- [x] Separar entrenador y mes en comparativas por turno y día de la semana, conservar colores y convertir la segunda en líneas; 9 pruebas correctas y selección de uno/dos/tres entrenadores, cifras exportadas, móvil y ambos temas verificados.

- [x] Situar el total encima de cada barra o torre apilada sin modificar sus cálculos; 12 vistas reales comprobadas en entrenadores, sesiones, cancelaciones, facturación, sexo, edad y altas/bajas, incluida pantalla móvil.

- [x] Corregir incidencias de cancelación en el diálogo: notas editadas guardadas sin copiarlas a sesiones futuras; 30 pruebas correctas y cancelación, guardado en serie y reapertura verificados con datos temporales eliminados.

- [x] Añadir incidencia opcional a Cliente Cancela y conservarla por cliente al guardar; 28 pruebas correctas, guardado y lectura en Historial/calendario y cierre sin guardar verificados con datos temporales eliminados.

- [x] Añadir selección de servicios al ajuste de sesiones restantes del centro; 11 pruebas correctas y guardado, recarga y saldo visible/oculto al cambiar de servicio verificados, restaurando los ajustes originales sin guardar sesiones.

- [x] Unificar las plazas reservadas/disponibles en Agenda y menú con el mismo bloque exacto, sin contar cola ni cancelaciones; 24 pruebas correctas y 35 sesiones reales comparadas al abrir, sin modificar datos.

- [x] Hacer efectiva «Cliente Cancela» antes de guardar: mostrar Cancelados, conservar No contabilizar individual y guardar cada cancelación sin confundirla con Quitar cliente; 38 pruebas y creación, guardado y reapertura reales verificados con datos temporales eliminados.

- [x] Eliminar selección manual de estado; calcular Reservada/Realizada por fecha y margen existente.
- [x] Añadir menú por cliente para quitar sin contabilizar o cancelar solo su reserva; conservar No contabilizar individual.
- [x] Mostrar estado agregado y número rojo de cancelaciones en Agenda e historial, preservando sesiones independientes.
- [x] Verificar reglas: 57 pruebas correctas y cancelación real individual, cambio de No contabilizar y cancelación del último cliente verificados; datos temporales eliminados.

- [x] Reducir el lapso al añadir, editar y eliminar sesiones: cierre sin esperar recargas de menús, actualización de Agenda por ID y refresco de vistas diaria/semanal; 13 pruebas correctas y creación, edición y borrado real de una sesión temporal vacía verificados (eliminada después), sin tocar reservas existentes.

- [x] Añadir opción desactivada por defecto en Funcionamiento para mostrar sesiones restantes debajo del cliente seleccionado al añadir o editar sesiones; 14 pruebas correctas y activación/desactivación verificadas con sesiones individuales y grupales reales, sin modificar reservas.

- [x] Guardar sesiones con Enter tras elegir cliente; extenderlo a servicios y creación de clientes, conservar selección antes de guardado y aislar menús anidados; 6 pruebas y guardado real sin cambiar datos verificados.

- [x] Corregir la selección antes de recoger las búsquedas con lupa; verificados perfil correcto, selección en invitaciones, borrado interior y clic exterior sin modificar datos.

- [x] Corregir coincidencias aproximadas que amplían búsquedas y totales; verificar Facturación, Clientes y Bonos con datos reales y 15 pruebas.

- [x] Excluir entrenadores inactivos de selectores de sesiones y facturas.
- [x] Registrar actividad histórica desde ahora y filtrar entrenadores en comparaciones por periodo; los periodos previos sin historial se conservan según sesiones registradas.
- [x] Probar selectores en navegador autenticado y reglas históricas (21 pruebas correctas).

- [x] Corregir Sesiones Totales según estados y contabilización, con 42 pruebas correctas y total de octubre verificado: 796 realizadas + 22 canceladas contabilizadas = 818.

- [x] Corregir y verificar que todas las reservas de una clase compartida aparecen en Agenda diaria y semanal.

- [x] Añadir distinción opcional de reservas online en Agenda, desactivada por defecto.
- [x] Ocultar cancelaciones online de una plaza sin cola, conservando su contabilización.
- [x] Verificar configuración y distinción en una reserva real; cancelaciones con pruebas sin modificar reservas de clientes.

- [x] Retirar del buzón la solicitud pendiente cuando el cliente la cancela.
- [x] Impedir en la base de datos que una reserva pendiente pase a cancelada y descuente bono.
- [x] Reparar la reserva incorrecta detectada y devolver la sesión descontada.
- [x] Verificar cancelación pendiente y acciones de confirmación/denegación.
- [x] Eliminar el lapso visual al cambiar entre reservar y cancelar.
- [x] Mantener toda edición de sesión pendiente hasta Guardar, incluidos clientes, cancelaciones y No contabilizar; 25 pruebas y cierre sin guardar, cancelación, sustitución y retirada reales verificados con datos temporales eliminados.
