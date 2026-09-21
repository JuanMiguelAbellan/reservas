// Feedback travels in the URL as a short code, and only codes from this list are ever displayed — a crafted link
// can therefore never make the site print attacker-chosen text.
const MESSAGES: Record<string, string> = {
  bad_credentials: 'Email o contraseña incorrectos.',
  too_many_attempts: 'Demasiados intentos fallidos. Espera unos minutos y vuelve a intentarlo.',
  invalid_email: 'El email no es válido.',
  weak_password: 'La contraseña debe tener al menos 8 caracteres.',
  invalid_slug: 'La dirección debe tener 3–40 caracteres: minúsculas, números y guiones.',
  invalid_name: 'Revisa los campos del formulario.',
  invalid_timezone: 'La zona horaria no es válida.',
  email_taken: 'Ya existe una cuenta con ese email.',
  slug_taken: 'Esa dirección ya está en uso.',
  invalid: 'Revisa los datos del formulario.',
  saved: 'Guardado.',
  cancelled: 'Reserva cancelada.',
  not_cancellable: 'Esa reserva ya no se puede cancelar.',
  time_off_ok: 'Ausencia guardada.',
  time_off_conflicts: 'Ausencia guardada, pero hay reservas confirmadas que coinciden. Cancélalas o avisa a los clientes.',
  hours_invalid: 'Cada tramo debe cerrar después de abrir.',
}

export const message = (code: string | string[] | undefined): string | null =>
  typeof code === 'string' && Object.hasOwn(MESSAGES, code) ? MESSAGES[code]! : null
