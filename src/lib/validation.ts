import { z } from 'zod'
import { isValidTimezone } from './slots'

const text = (min: number, max: number) => z.string().trim().min(min).max(max)

export const emailSchema = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email no válido')

export const registerSchema = z.object({
  email: emailSchema,
  password: z.string().min(8, 'Mínimo 8 caracteres').max(200),
  businessName: text(1, 80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Solo minúsculas, números y guiones').min(3).max(40),
  timezone: z.string().refine(isValidTimezone, 'Zona horaria no válida'),
})

export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(200) })

export const bookingRequestSchema = z.object({
  serviceId: z.uuid(),
  startsAt: z.iso.datetime(),
  name: text(1, 100),
  email: emailSchema,
})

export const serviceSchema = z.object({
  name: text(1, 80),
  durationMin: z.coerce.number().int().min(5).max(480),
  bufferMin: z.coerce.number().int().min(0).max(120),
  price: z.coerce.number().min(0).max(100000),
})

export const timeOffSchema = z.object({
  resourceId: z.uuid().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  reason: z.string().trim().max(200).default(''),
})

export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
