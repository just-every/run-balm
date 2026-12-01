const spanish: Record<string, string> = {
  booking_refused: 'Revise los datos de la cita y vuelva a intentarlo.',
  online_booking_closed: 'Las citas en línea están cerradas. Comuníquese con la clínica para pedir una cita.',
  clinic_time_zone_not_set: 'La clínica aún no ha configurado su zona horaria.',
  clinic_holiday: 'La clínica estará cerrada en esa fecha. Elija otro horario.',
  practitioner_not_found: 'Elija un profesional de la lista.',
  service_not_found: 'Elija un servicio de la lista.',
  room_not_found: 'Elija una ubicación de la lista.',
  invalid_start: 'Elija un horario de la lista.',
  invalid_from: 'Elija una fecha de inicio válida.',
  slot_unavailable: 'Ese horario ya no está disponible. Elija otro horario.',
  invalid_first_name: 'Escriba su nombre.',
  invalid_last_name: 'Escriba su apellido.',
  invalid_date_of_birth: 'Escriba una fecha de nacimiento válida.',
  invalid_email: 'Escriba un correo electrónico válido.',
  enter_a_US_phone_number_or_include_the_country_code: 'Escriba un número de teléfono válido de EE. UU. o incluya el código de país.',
  privacy_acknowledgement_required: 'Para reservar la cita, marque la casilla de privacidad.',
  too_many_online_bookings: 'Ya tiene demasiadas citas en línea pendientes. Comuníquese con la clínica para reservar otra.',
  contact_clinic_about_matching_patient_files: 'Comuníquese con la clínica para confirmar su expediente antes de reservar.',
  book_a_new_practitioner_from_the_patient_portal: 'Reserve con un profesional nuevo desde el portal del paciente.',
  service_self_booking_disabled: 'Este servicio no se puede reservar en línea. Comuníquese con la clínica.',
  self_booking_notice_required: 'Elija un horario con más anticipación.',
  contact_clinic_about_visit_authorization: 'Comuníquese con la clínica para consultar la autorización de su visita.',
  record_the_patients_coverage_choice: 'Indique cómo pagará la visita.',
  record_the_requested_estimate_delivery_method: 'Elija cómo desea recibir el presupuesto por escrito.',
  choose_your_payment_coverage_before_booking: 'Antes de reservar, indique cómo pagará la visita.',
  confirm_the_booking_payment_amount: 'Confirme el importe del pago antes de reservar.',
  booking_price_changed_review_the_amount: 'Cambió el precio de la cita. Revise el importe y vuelva a confirmarlo.',
  contact_clinic_before_booking_payment: 'Comuníquese con la clínica antes de reservar una cita que requiere pago.',
  booking_payment_unavailable: 'El pago en línea no está disponible. Comuníquese con la clínica.',
  intake_already_received: 'La clínica ya recibió este formulario.',
  intake_form_changed_reload: 'El formulario cambió. Complete la versión actual que aparece a continuación.',
  consent_policy_changed_reload: 'Los documentos cambiaron. Revise las versiones que aparecen a continuación.',
  draw_or_type_your_signature: 'Dibuje o escriba su firma antes de enviar el formulario.',
  invalid_signer_name: 'Escriba el nombre completo de la persona que firma.',
  invalid_signer_relationship: 'Indique en calidad de qué firma.',
  invalid_typed_signature: 'Escriba una firma válida de hasta 150 caracteres.',
  invalid_signature: 'Vuelva a dibujar su firma o escríbala en el campo de texto.',
  signature_too_large: 'Dibuje una firma más sencilla o escríbala en el campo de texto.',
  card_photo_too_large: 'Cada foto debe pesar 1,9 MB o menos.',
  card_photo_must_be_jpeg_png_or_webp: 'Adjunte una foto en formato JPEG, PNG o WebP.',
  invalid_card_photo: 'No se pudo leer la foto. Adjunte otra en formato JPEG, PNG o WebP.',
  intake_upload_too_large: 'El tamaño total de los archivos es demasiado grande. Adjunte fotos más pequeñas.',
  add_primary_insurance_first: 'Agregue el seguro principal antes del secundario.',
  choose_the_insurance_payer: 'Elija la aseguradora antes de agregar los datos de la póliza.',
  choose_a_clinic_payer: 'Elija una aseguradora de la lista de la clínica.',
  add_both_sides_of_the_insurance_card: 'Adjunte el frente y el reverso de la tarjeta del seguro.',
  add_a_photo_id: 'Adjunte un documento de identidad con foto.',
  invalid_subscriber_relationship: 'Indique la relación del paciente con el titular de la póliza.',
  invalid_member_id: 'Escriba el número de afiliación que figura en la tarjeta.',
  invalid_subscriber_first_name: 'Escriba el nombre del titular de la póliza.',
  invalid_subscriber_last_name: 'Escriba el apellido del titular de la póliza.',
  invalid_subscriber_date_of_birth: 'Escriba una fecha de nacimiento válida para el titular.',
  invalid_intake_form: 'No se pudo leer el formulario. Vuelva a abrir la página e inténtelo de nuevo.',
  cross_site_request_refused: 'Abra el formulario en el sitio de la clínica y vuelva a intentarlo.',
}

export function spanishPublicRefusal(code: string, status: number): string {
  if (Object.hasOwn(spanish, code)) return spanish[code]
  if (code.startsWith('answer_required_')) return 'Responda todas las preguntas obligatorias.'
  if (code.startsWith('answer_too_long_')) return 'Una de las respuestas es demasiado larga.'
  if (code.startsWith('invalid_date_')) return 'Elija una fecha válida en el calendario.'
  if (code.startsWith('outcome_answer_out_of_range_')) return 'Escriba un número entero dentro del intervalo indicado.'
  if (code.startsWith('review_consent_')) return 'Revise los documentos y seleccione una opción en cada uno.'
  if (status === 429) return 'Demasiadas solicitudes. Espere hasta 15 minutos e inténtelo de nuevo.'
  if (status >= 500) return 'No se pudo completar la solicitud. Actualice la página e inténtelo de nuevo.'
  return 'Revise los datos del formulario e inténtelo de nuevo. Si el problema continúa, comuníquese con la clínica.'
}
