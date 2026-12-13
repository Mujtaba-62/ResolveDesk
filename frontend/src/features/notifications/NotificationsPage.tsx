import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { Notification, Page } from '../../api/types'
import { Button, EmptyState, ErrorState, LoadingSkeleton, Pagination, cx } from '../../components/ui'
import { useOrg } from '../../hooks/useOrg'
import { PageHeader } from '../../layouts/AppShell'
import { fmtDateTime, humanize } from '../../lib/format'

export function NotificationsPage() {
  const { base, orgId, path } = useOrg()
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const q = useQuery({ queryKey: [orgId, 'notifications', page, unreadOnly], queryFn: () => api.get<Page<Notification> & { unread: number }>(`${base}/notifications`, { page, limit: 20, unreadOnly }), refetchInterval: 30_000, placeholderData: keepPreviousData })
  const refresh = () => qc.invalidateQueries({ queryKey: [orgId, 'notifications'] })
  const read = useMutation({ mutationFn: (id: string) => api.patch(`${base}/notifications/${id}/read`), onSuccess: refresh })
  const all = useMutation({ mutationFn: () => api.post(`${base}/notifications/read-all`), onSuccess: refresh })
  return (
    <>
      <PageHeader title="Notifications" subtitle={q.data ? `${q.data.unread} unread` : undefined} actions={<>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1) }} className="accent-brand-700" />Unread only</label>
        <Button variant="secondary" disabled={!q.data?.unread} loading={all.isPending} onClick={() => all.mutate()}>Mark all read</Button></>} />
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState error={q.error} /> : q.data!.items.length === 0 ? <EmptyState title="No notifications" /> : (
        <>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            {q.data!.items.map((n) => (
              <li key={n.id} className={cx('flex items-start gap-3 px-4 py-3', !n.readAt && 'bg-brand-50/60')}>
                <span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-brand-600')} aria-label={n.readAt ? 'Read' : 'Unread'} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-slate-900">{n.ticketId ? <Link className="hover:text-brand-700" to={path(`/tickets/${n.ticketId}`)} onClick={() => !n.readAt && read.mutate(n.id)}>{n.message}</Link> : n.message}</div>
                  <div className="text-xs text-slate-500">{humanize(n.type)} · {fmtDateTime(n.createdAt)}</div>
                </div>
                {!n.readAt && <Button size="sm" variant="ghost" onClick={() => read.mutate(n.id)}>Mark read</Button>}
              </li>
            ))}
          </ul>
          <Pagination page={page} totalPages={q.data!.meta.totalPages} total={q.data!.meta.total} onPage={setPage} />
        </>
      )}
    </>
  )
}
