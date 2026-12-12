/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Files } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { useAuthStore } from '@/stores/auth-store'

import { deleteInvoiceTemplate, saveInvoiceTemplate } from '../api'
import { useInvoiceTemplates } from '../hooks/use-invoice-templates'
import type { InvoiceTemplate } from '../types'
import { InvoiceTemplateEditor } from './template-editor'

export function InvoiceTemplatesDialog() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<{ template?: InvoiceTemplate } | null>(
    null
  )
  const [removing, setRemoving] = useState<InvoiceTemplate | null>(null)
  const userId = useAuthStore((state) => state.auth.user?.id)
  const client = useQueryClient()
  const query = useInvoiceTemplates(open)
  const change = useMutation({
    mutationFn: async (action: {
      template: InvoiceTemplate
      remove?: boolean
    }) => {
      if (action.remove) return deleteInvoiceTemplate(action.template.id)
      return saveInvoiceTemplate(
        { ...action.template, is_default: true },
        action.template.id
      )
    },
    onSuccess: async (_result, action) => {
      await client.invalidateQueries({
        queryKey: ['invoice-templates', userId],
      })
      toast.success(
        action.remove
          ? t('Invoice template deleted')
          : t('Invoice template saved')
      )
      setRemoving(null)
    },
  })
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!change.isPending) setOpen(next)
        }}
        headerClassName='border-b pb-3 pe-7'
        titleClassName='flex items-center gap-2.5 font-semibold leading-snug'
        footerClassName='flex-row justify-end sm:py-4'
        title={
          <>
            <IconBadge tone='primary' size='title'>
              <Files />
            </IconBadge>
            {t('Invoice templates')}
          </>
        }
        description={t(
          'Save company details as templates. The default template is filled in automatically for new applications.'
        )}
        trigger={
          <Button
            variant='outline'
            title={t('Invoice templates')}
            className='max-[380px]:size-9 max-[380px]:p-0'
          >
            <Files aria-hidden='true' />
            <span className='max-[380px]:sr-only'>
              {t('Invoice templates')}
            </span>
          </Button>
        }
        footer={
          <Button
            disabled={
              query.isPending ||
              query.isError ||
              (query.data?.length ?? 0) >= 20 ||
              change.isPending
            }
            onClick={() => setEditing({})}
          >
            {t('Add invoice template')}
          </Button>
        }
      >
        {query.isPending && <LoadingState />}
        {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
        {query.isSuccess && query.data.length === 0 && (
          <EmptyState
            title={t('No invoice templates')}
            description={t(
              'Save your invoice details once and reuse them for future applications.'
            )}
          />
        )}
        {query.isSuccess && (
          <ul className='space-y-3'>
            {query.data.map((template) => (
              <li
                key={template.id}
                aria-label={template.name}
                className='grid min-w-0 items-center gap-x-3 gap-y-1.5 rounded-xl border p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4'
              >
                <div className='flex min-w-0 flex-wrap items-center gap-2'>
                  <h3 className='min-w-0 font-medium [overflow-wrap:anywhere]'>
                    {template.name}
                  </h3>
                  {template.is_default && (
                    <span className='bg-primary/10 text-primary rounded-md px-2 py-0.5 text-xs font-medium'>
                      {t('Default')}
                    </span>
                  )}
                </div>
                <p className='text-muted-foreground text-sm [overflow-wrap:anywhere] sm:col-start-1'>
                  {template.title}
                </p>
                <div className='flex flex-wrap gap-2 max-sm:mt-1 sm:col-start-2 sm:row-span-2 sm:row-start-1'>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={change.isPending}
                    onClick={() => setEditing({ template })}
                  >
                    {t('Edit')}
                  </Button>
                  {!template.is_default && (
                    <Button
                      variant='outline'
                      size='sm'
                      disabled={change.isPending}
                      onClick={() => change.mutate({ template })}
                    >
                      {t('Set as default')}
                    </Button>
                  )}
                  <Button
                    variant='ghost'
                    className='text-destructive hover:text-destructive'
                    size='sm'
                    disabled={change.isPending}
                    onClick={() => setRemoving(template)}
                  >
                    {t('Delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
      {editing && (
        <InvoiceTemplateEditor
          template={editing.template}
          onClose={() => setEditing(null)}
        />
      )}
      <ConfirmDialog
        className='[overflow-wrap:anywhere]'
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next && !change.isPending) setRemoving(null)
        }}
        title={t('Delete invoice template')}
        desc={t(
          'Delete this template? Existing invoice applications will not be changed.'
        )}
        destructive
        confirmText={t('Delete')}
        isLoading={change.isPending}
        handleConfirm={() => {
          if (removing) change.mutate({ template: removing, remove: true })
        }}
      >
        <p className='bg-muted/50 rounded-lg px-3 py-2 text-sm font-medium'>
          {removing?.name}
        </p>
      </ConfirmDialog>
    </>
  )
}
