import { z } from 'zod'

export const MAX_FILES = 5
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const ALLOWED_EXT = ['.pdf', '.png', '.jpg', '.jpeg', '.txt']

export const ticketSchema = z.object({
  type: z.enum(['COMPLAINT', 'SERVICE_REQUEST']),
  subject: z.string().trim().min(5, 'Subject must be at least 5 characters').max(150, 'Subject must be at most 150 characters'),
  description: z.string().trim().min(10, 'Describe the issue in at least 10 characters').max(5000, 'Description must be at most 5000 characters'),
  categoryId: z.string().optional(),
})
export type TicketForm = z.infer<typeof ticketSchema>

export function validateFiles(files: File[]): string | null {
  if (files.length > MAX_FILES) return `You can attach at most ${MAX_FILES} files`
  for (const f of files) {
    const ext = f.name.slice(f.name.lastIndexOf('.')).toLowerCase()
    if (!ALLOWED_EXT.includes(ext)) return `${f.name}: only PDF, PNG, JPEG and text files are allowed`
    if (f.size > MAX_FILE_BYTES) return `${f.name} is larger than 10 MB`
    if (f.size === 0) return `${f.name} is empty`
  }
  return null
}
