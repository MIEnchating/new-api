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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookmarkPlus,
  CircleAlert,
  FileText,
  ListChecks,
  ReceiptText,
  Send,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState, type ReactElement } from 'react'
import { FormProvider, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { createInvoiceRequest, getInvoiceSettings } from '../api'
import { useInvoiceTemplates } from '../hooks/use-invoice-templates'
import {
  invoiceApplicationSchema,
  invoiceDetailsSchema,
  emptyInvoiceDetails,
  type InvoiceDetails,
  type InvoiceApplication,
} from '../lib/schema'
import type { InvoiceOrder } from '../types'
import { InvoiceDetailsFields } from './invoice-details-fields'
import { InvoiceOrderPicker } from './order-picker'
import { InvoiceTemplateEditor } from './template-editor'

export function InvoiceApplicationForm(props: {
  onSubmitted: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger?: ReactElement
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const userEmail = useAuthStore((state) => state.auth.user?.email)
  const [templateId, setTemplateId] = useState<string | null>(null)
  const [savingDetails, setSavingDetails] = useState<InvoiceDetails | null>(
    null
  )
  const formId = useId()
  const [selectedOrders, setSelectedOrders] = useState<InvoiceOrder[]>([])
  const invoiceAmount = selectedOrders.reduce(
    (sum, order) => sum + order.money,
    0
  )
  const settings = useQuery({
    queryKey: ['invoices', 'settings'],
    queryFn: getInvoiceSettings,
    enabled: props.open ?? true,
  })
  const templates = useInvoiceTemplates(props.open ?? true)
  const selectedTemplate = templates.data?.find((template) =>
    templateId === null
      ? template.is_default
      : String(template.id) === templateId
  )
  const minimumAmount = settings.data?.minimum_amount
  // Ignore only floating-point addition noise; the server compares decimal amounts.
  const meetsMinimum =
    minimumAmount !== undefined &&
    invoiceAmount +
      Number.EPSILON * Math.max(1, invoiceAmount) * selectedOrders.length >=
      minimumAmount
  const client = useQueryClient()
  const initialValues = useMemo<InvoiceApplication>(
    () => ({
      order_ids: [],
      title_type: 'company',
      title: selectedTemplate?.title ?? '',
      tax_id: selectedTemplate?.tax_id ?? '',
      email: selectedTemplate?.email || userEmail || '',
      invoice_address: selectedTemplate?.invoice_address ?? '',
      invoice_phone: selectedTemplate?.invoice_phone ?? '',
      bank_name: selectedTemplate?.bank_name ?? '',
      bank_account: selectedTemplate?.bank_account ?? '',
      remark: '',
    }),
    [selectedTemplate, userEmail]
  )
  const form = useForm<InvoiceApplication>({
    resolver: zodResolver(invoiceApplicationSchema),
    defaultValues: initialValues,
  })
  const { getFieldState, resetField } = form
  useEffect(() => {
    if (props.open === false) return
    // Templates may arrive after the user starts editing or selecting orders.
    for (const name of [
      'title',
      'tax_id',
      'email',
      'invoice_address',
      'invoice_phone',
      'bank_name',
      'bank_account',
    ] as const) {
      if (!getFieldState(name).isDirty) {
        resetField(name, { defaultValue: initialValues[name] })
      }
    }
  }, [initialValues, props.open, getFieldState, resetField])
  const mutation = useMutation({
    mutationFn: createInvoiceRequest,
    onSuccess: (_request, input) => {
      void client.invalidateQueries({ queryKey: ['invoices'] })
      toast.success(t('Invoice application submitted'))
      form.reset({ ...input, order_ids: [], remark: '' })
      setSelectedOrders([])
      setTemplateId(null)
      props.onSubmitted()
    },
  })
  const canSubmit =
    !mutation.isPending &&
    selectedOrders.length > 0 &&
    meetsMinimum &&
    !settings.isError
  const templateOptions = [
    { value: '', label: t('No template') },
    ...(templates.data ?? []).map((template) => ({
      value: String(template.id),
      label: template.name + (template.is_default ? ` (${t('Default')})` : ''),
    })),
  ]
  return (
    <>
      <Dialog
        title={
          <span className='flex items-center gap-2.5'>
            <IconBadge tone='primary' size='title'>
              <ReceiptText />
            </IconBadge>
            {t('Request invoice')}
          </span>
        }
        open={props.open ?? true}
        trigger={props.trigger}
        onOpenChange={(open) => {
          if (mutation.isPending) return
          setTemplateId(null)
          form.reset(initialValues)
          setSelectedOrders([])
          props.onOpenChange?.(open)
        }}
        contentClassName='sm:max-w-[min(1120px,calc(100vw-3rem))] overflow-hidden'
        headerClassName='border-b pb-3 pe-7'
        titleClassName='font-semibold leading-snug'
        showCloseButton={!mutation.isPending}
        footerClassName='flex-col gap-2 py-3 sm:items-center sm:justify-between sm:gap-4 sm:py-4'
        footer={
          <>
            <div
              className='flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2'
              aria-live='polite'
            >
              <div className='flex items-baseline gap-3'>
                <span className='text-muted-foreground text-sm'>
                  {t('Invoice amount')}
                </span>
                <output
                  aria-label={t('Invoice amount')}
                  className='text-primary text-xl leading-none font-semibold tracking-tight tabular-nums sm:text-2xl'
                >
                  {formatNumber(invoiceAmount, locale)}
                </output>
              </div>
              {minimumAmount !== undefined && !meetsMinimum && (
                <p
                  role='alert'
                  className='flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400'
                >
                  <CircleAlert
                    className='size-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span>
                    {t('Minimum invoice amount: {{amount}}', {
                      amount: formatNumber(minimumAmount, locale),
                    })}
                  </span>
                </p>
              )}
              {minimumAmount !== undefined && meetsMinimum && (
                <p className='text-muted-foreground text-xs'>
                  {t('Minimum invoice amount: {{amount}}', {
                    amount: formatNumber(minimumAmount, locale),
                  })}
                </p>
              )}
            </div>
            <div className='flex w-full items-center justify-end gap-2 sm:w-auto'>
              <Button
                variant='outline'
                disabled={mutation.isPending}
                onClick={() => {
                  setTemplateId(null)
                  form.reset(initialValues)
                  setSelectedOrders([])
                  props.onOpenChange?.(false)
                }}
              >
                {t('Cancel')}
              </Button>
              <Button
                type='submit'
                form={formId}
                disabled={!canSubmit}
                className='h-auto min-h-9 min-w-0 flex-1 whitespace-normal sm:flex-none'
              >
                <Send className='size-4' aria-hidden='true' />
                {t('Submit invoice application')}
              </Button>
            </div>
          </>
        }
      >
        <FormProvider {...form}>
          <form
            id={formId}
            className='grid min-w-0 items-stretch gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(21rem,36%)]'
            onSubmit={form.handleSubmit((input) => {
              if (canSubmit) mutation.mutate(input)
            })}
          >
            <section
              aria-label={t('Select orders')}
              className='flex min-h-0 min-w-0 flex-col gap-3 rounded-xl border p-3 sm:p-4'
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <h3 className='flex items-center gap-2 text-sm font-semibold'>
                  <ListChecks
                    className='text-primary size-4'
                    aria-hidden='true'
                  />
                  {t('Select orders')}
                </h3>
                {selectedOrders.length > 0 && (
                  <span
                    className='bg-primary/10 text-primary rounded-md px-2 py-1 text-xs font-medium tabular-nums'
                    aria-live='polite'
                  >
                    {t('Selected orders: {{count}}', {
                      count: formatNumber(selectedOrders.length, locale),
                    })}
                  </span>
                )}
              </div>
              {settings.data && (
                <p className='bg-muted/50 text-muted-foreground rounded-lg px-3 py-2 text-xs leading-relaxed'>
                  {settings.data.application_days > 0
                    ? t(
                        'Apply within {{days}} days after payment. Orders currently invoiced or awaiting processing cannot be selected again.',
                        { days: settings.data.application_days }
                      )
                    : t(
                        'Orders currently invoiced or awaiting processing cannot be selected again.'
                      )}
                </p>
              )}
              {settings.isPending && <LoadingState />}
              {settings.isError && (
                <ErrorState
                  className='min-h-0'
                  onRetry={() => void settings.refetch()}
                />
              )}
              <InvoiceOrderPicker
                selected={selectedOrders}
                enabled={props.open ?? true}
                onChange={(orders) => {
                  setSelectedOrders(orders)
                  form.setValue(
                    'order_ids',
                    orders.map((order) => order.id),
                    { shouldValidate: true }
                  )
                }}
                disabled={mutation.isPending}
              />
            </section>
            <section
              aria-label={t('Invoice details')}
              className='bg-muted/25 flex min-w-0 flex-col gap-3 rounded-xl border p-3 sm:p-4'
            >
              <h3 className='flex items-center gap-2 text-sm font-semibold'>
                <FileText className='text-primary size-4' aria-hidden='true' />
                {t('Invoice details')}
              </h3>
              <div className='grid min-w-0 gap-1.5'>
                <div className='flex flex-wrap items-center justify-between gap-1'>
                  <Label htmlFor={`${formId}-template`}>
                    {t('Invoice template')}
                  </Label>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='text-primary h-auto min-h-7 max-w-full whitespace-normal'
                    disabled={
                      mutation.isPending || (templates.data?.length ?? 0) >= 20
                    }
                    onClick={async () => {
                      const valid = await form.trigger([
                        'title',
                        'tax_id',
                        'email',
                        'invoice_address',
                        'invoice_phone',
                        'bank_name',
                        'bank_account',
                      ])
                      if (valid) {
                        setSavingDetails(
                          invoiceDetailsSchema.parse(form.getValues())
                        )
                      }
                    }}
                  >
                    <BookmarkPlus aria-hidden='true' />
                    {t('Save as invoice template')}
                  </Button>
                </div>
                <Select
                  items={templateOptions}
                  value={selectedTemplate ? String(selectedTemplate.id) : ''}
                  disabled={mutation.isPending || templates.isPending}
                  onValueChange={(id) => {
                    if (id === null) return
                    setTemplateId(id)
                    const template = templates.data?.find(
                      (item) => String(item.id) === id
                    )
                    const details = template
                      ? invoiceDetailsSchema.parse(template)
                      : { ...emptyInvoiceDetails, email: userEmail ?? '' }
                    form.reset({ ...form.getValues(), ...details })
                  }}
                >
                  <SelectTrigger
                    className='bg-background w-full min-w-0'
                    id={`${formId}-template`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {templateOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              {templates.isPending && (
                <div role='status'>
                  <LoadingState inline size='sm' message={t('Loading...')} />
                </div>
              )}
              {templates.isError && (
                <ErrorState
                  className='min-h-0'
                  description={t(
                    'Invoice templates could not be loaded. You can enter details manually or retry.'
                  )}
                  onRetry={() => void templates.refetch()}
                />
              )}
              <InvoiceDetailsFields disabled={mutation.isPending} />
              <div className='grid gap-2'>
                <Label htmlFor='invoice-remark'>{t('Remarks')}</Label>
                <Textarea
                  id='invoice-remark'
                  className='bg-background min-h-20 resize-y'
                  maxLength={1000}
                  {...form.register('remark')}
                  disabled={mutation.isPending}
                />
              </div>
            </section>
          </form>
        </FormProvider>
      </Dialog>
      {savingDetails && (
        <InvoiceTemplateEditor
          details={savingDetails}
          onClose={() => setSavingDetails(null)}
          onSaved={(template) => setTemplateId(String(template.id))}
        />
      )}
    </>
  )
}
