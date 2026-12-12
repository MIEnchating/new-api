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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FilePenLine } from 'lucide-react'
import { useId } from 'react'
import { Controller, FormProvider, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuthStore } from '@/stores/auth-store'

import { saveInvoiceTemplate } from '../api'
import {
  emptyInvoiceDetails,
  invoiceTemplateSchema,
  type InvoiceDetails,
  type InvoiceTemplateInput,
} from '../lib/schema'
import type { InvoiceTemplate } from '../types'
import { InvoiceDetailsFields } from './invoice-details-fields'

export function InvoiceTemplateEditor(props: {
  template?: InvoiceTemplate
  details?: InvoiceDetails
  onClose: () => void
  onSaved?: (template: InvoiceTemplate) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const userEmail = useAuthStore((state) => state.auth.user?.email)
  const client = useQueryClient()
  const form = useForm<InvoiceTemplateInput>({
    resolver: zodResolver(invoiceTemplateSchema),
    defaultValues: props.template ?? {
      ...emptyInvoiceDetails,
      email: userEmail ?? '',
      ...props.details,
      name: props.details?.title ?? '',
      is_default: false,
    },
  })
  const save = useMutation({
    mutationFn: (input: InvoiceTemplateInput) =>
      saveInvoiceTemplate(input, props.template?.id),
    onSuccess: async (template) => {
      await client.invalidateQueries({
        queryKey: ['invoice-templates', userId],
      })
      toast.success(t('Invoice template saved'))
      props.onSaved?.(template)
      props.onClose()
    },
  })
  return (
    <Dialog
      open
      headerClassName='border-b pb-3 pe-7'
      titleClassName='flex items-center gap-2.5 font-semibold leading-snug'
      footerClassName='flex-row justify-end sm:py-4'
      title={
        <>
          <IconBadge tone='primary' size='title'>
            <FilePenLine />
          </IconBadge>
          {props.template
            ? t('Edit invoice template')
            : t('Save invoice template')}
        </>
      }
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      showCloseButton={!save.isPending}
      footer={
        <>
          <Button
            variant='outline'
            disabled={save.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          <Button type='submit' form={id} disabled={save.isPending}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <FormProvider {...form}>
        <form
          id={id}
          className='grid min-w-0 gap-4 sm:grid-cols-2 [&>[data-slot=collapsible]]:col-span-full'
          onSubmit={form.handleSubmit((input) => save.mutate(input))}
        >
          <div className='space-y-2'>
            <Label htmlFor={`${id}-name`}>{t('Template name')}</Label>
            <Input
              id={`${id}-name`}
              maxLength={80}
              aria-required='true'
              disabled={save.isPending}
              aria-invalid={Boolean(form.formState.errors.name)}
              aria-describedby={
                form.formState.errors.name ? `${id}-name-error` : undefined
              }
              {...form.register('name')}
            />
            {form.formState.errors.name && (
              <p
                id={`${id}-name-error`}
                role='alert'
                className='text-destructive text-sm'
              >
                {t('Invalid invoice template details')}
              </p>
            )}
          </div>
          <InvoiceDetailsFields wide disabled={save.isPending} />
          <Controller
            control={form.control}
            name='is_default'
            render={({ field }) => (
              <div className='bg-muted/40 col-span-full flex items-center gap-2 rounded-lg px-3 py-2.5'>
                <Checkbox
                  id={`${id}-default`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  disabled={save.isPending || props.template?.is_default}
                />
                <Label htmlFor={`${id}-default`}>{t('Set as default')}</Label>
              </div>
            )}
          />
        </form>
      </FormProvider>
    </Dialog>
  )
}
