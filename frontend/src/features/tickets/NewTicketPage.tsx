import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../../api/client'
import type { Category } from '../../api/types'
import { Button, Card, Field, Input, Select, Textarea, useToast } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fileSize } from '../../lib/format'
import { ticketSchema, validateFiles, type TicketForm } from './schemas'

export function NewTicketPage() {
  const { base, orgId, path } = useOrg()
  const nav = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const [files, setFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ id: string; reference: string; uploadError?: string } | null>(null)
  const cats = useQuery({ queryKey: [orgId, 'categories'], queryFn: () => api.get<Category[]>(`${base}/categories`) })
  const { register, handleSubmit, watch, formState: { errors } } = useForm<TicketForm>({ resolver: zodResolver(ticketSchema), defaultValues: { type: 'COMPLAINT', subject: '', description: '', categoryId: '' } })
  const desc = watch('description') ?? ''

  const submit = useMutation({
    mutationFn: async (v: TicketForm) => {
      const t = await api.post<{ id: string; reference: string }>(`${base}/tickets`, { type: v.type, subject: v.subject, description: v.description, categoryId: v.categoryId || null })
      let uploadError: string | undefined
      if (files.length) {
        const fd = new FormData()
        files.forEach((f) => fd.append('files', f))
        try { await api.upload(`${base}/tickets/${t.id}/attachments`, fd) } catch (e) { uploadError = e instanceof Error ? e.message : 'Upload failed' }
      }
      return { ...t, uploadError }
    },
    onSuccess: (t) => { qc.invalidateQueries({ queryKey: [orgId, 'tickets'] }); qc.invalidateQueries({ queryKey: [orgId, 'analytics'] }); setCreated(t); toast('success', `Ticket ${t.reference} submitted`) },
  })

  if (created) {
    return (
      <Card className="mx-auto max-w-xl text-center">
        <div className="py-6">
          <div className="text-4xl" aria-hidden>✅</div>
          <h1 className="mt-2 text-lg font-semibold">Ticket submitted</h1>
          <p className="mt-1 text-slate-600">Your reference is <span className="font-mono font-semibold text-slate-900">{created.reference}</span>. We will notify you as it progresses.</p>
          {created.uploadError && <p role="alert" className="mt-2 text-sm text-rose-700">The ticket was created, but attachments failed: {created.uploadError}. You can retry from the ticket page.</p>}
          <div className="mt-5 flex justify-center gap-2"><Button onClick={() => nav(path(`/tickets/${created.id}`))}>View ticket</Button><Button variant="secondary" onClick={() => { setCreated(null); setFiles([]) }}>Submit another</Button></div>
        </div>
      </Card>
    )
  }

  return (
    <>
      <PageHeader title="New ticket" subtitle="Describe the problem or request. Our triage assistant suggests the right team if you are not sure." />
      <Card className="max-w-3xl">
        <form className="space-y-5" onSubmit={handleSubmit((v) => { const fe = validateFiles(files); setFileError(fe); if (!fe) submit.mutate(v) })} noValidate>
          {submit.isError && <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-200">{submit.error instanceof ApiError ? submit.error.message : 'Could not submit ticket'}</div>}
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">Type</legend>
            <div className="flex gap-3">
              {[['COMPLAINT', 'Complaint', 'Something is broken or wrong'], ['SERVICE_REQUEST', 'Service request', 'Ask for something new']].map(([v, l, h]) => (
                <label key={v} className="flex flex-1 cursor-pointer items-start gap-2 rounded-lg p-3 ring-1 ring-slate-200 has-[:checked]:bg-brand-50 has-[:checked]:ring-brand-600">
                  <input type="radio" value={v} {...register('type')} className="mt-1 accent-brand-700" />
                  <span><span className="block text-sm font-medium">{l}</span><span className="text-xs text-slate-500">{h}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field id="subject" label="Subject" error={errors.subject?.message}><Input id="subject" maxLength={150} aria-invalid={!!errors.subject} placeholder="e.g. Wi-Fi unavailable in lab 3" {...register('subject')} /></Field>
          <Field id="description" label="Description" error={errors.description?.message} hint={`${desc.length}/5000`}><Textarea id="description" rows={6} maxLength={5000} aria-invalid={!!errors.description} placeholder="What happened, where, and since when?" {...register('description')} /></Field>
          <Field id="category" label="Category (optional)" hint="Leave empty to let the triage assistant suggest one.">
            <Select id="category" {...register('categoryId')}><option value="">Not sure</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.departmentName})</option>)}</Select>
          </Field>
          <Field id="files" label="Attachments (optional)" hint="Up to 5 files, 10 MB each. PDF, PNG, JPEG or text." error={fileError ?? undefined}>
            <input id="files" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt" className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200"
              onChange={(e) => { const fs = Array.from(e.target.files ?? []); setFiles(fs); setFileError(validateFiles(fs)) }} />
          </Field>
          {files.length > 0 && <ul className="text-sm text-slate-600">{files.map((f) => <li key={f.name}>📎 {f.name} <span className="text-slate-400">({fileSize(f.size)})</span></li>)}</ul>}
          <div className="flex justify-end gap-2"><Link to={path('/tickets')}><Button type="button" variant="secondary">Cancel</Button></Link><Button type="submit" loading={submit.isPending}>Submit ticket</Button></div>
        </form>
      </Card>
    </>
  )
}
