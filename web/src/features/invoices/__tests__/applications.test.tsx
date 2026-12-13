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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AxiosProgressEvent } from 'axios'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { downloadInvoiceFile } from '../api'
import { InvoiceApplicationForm } from '../components/application-form'
import { InvoiceCopyButton } from '../components/copy-invoice-button'
import { InvoiceCopySettingsDialog } from '../components/copy-settings'
import { InvoiceEmailTemplatesDialog } from '../components/email-templates'
import { InvoiceFileUpload } from '../components/file-upload'
import { InvoiceOrderManagement } from '../components/invoice-order-management'
import { InvoiceNotificationDialog } from '../components/notification-settings'
import { InvoiceOrderPicker } from '../components/order-picker'
import { InvoiceProcessDialog } from '../components/process-dialog'
import { InvoiceRequestList } from '../components/request-list'
import { InvoiceSettingsDialog } from '../components/settings'
import { InvoiceTemplatesDialog } from '../components/templates-dialog'
import { InvoicesPage } from '../index'
import type { InvoiceRequest, InvoiceTemplate } from '../types'

const clients: QueryClient[] = []
afterEach(() => {
  clients.forEach((client) => client.clear())
  clients.length = 0
  useAuthStore.getState().auth.setUser(null)
})

function renderInvoice(
  ui?: React.ReactNode,
  minimumAmount: number | null = 0,
  templates: InvoiceTemplate[] | null = []
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  if (minimumAmount !== null) {
    client.setQueryDefaults(['invoices', 'settings'], { staleTime: Infinity })
    client.setQueryData(['invoices', 'settings'], {
      minimum_amount: minimumAmount,
      application_days: 90,
      copy_fields: [
        'title',
        'title_type',
        'tax_id',
        'email',
        'invoice_address',
        'invoice_phone',
        'bank_name',
        'bank_account',
        'amount',
        'remark',
      ],
    })
  }
  if (templates !== null) {
    client.setQueryDefaults(['invoice-templates'], { staleTime: Infinity })
    client.setQueryData(
      ['invoice-templates', useAuthStore.getState().auth.user?.id],
      templates
    )
  }
  clients.push(client)
  return render(
    <QueryClientProvider client={client}>
      {ui ?? <InvoicesPage />}
    </QueryClientProvider>
  )
}

const pending: InvoiceRequest = {
  id: 4,
  user_id: 8,
  title_type: 'company',
  title: 'Example Company',
  tax_id: 'TAX123',
  email: 'billing@example.com',
  remark: '',
  status: 'pending',
  created_at: 1,
  processed_at: 0,
  processed_by: 0,
  invoice_number: '',
  invoice_url: '',
  process_note: '',
  orders: [{ id: 1, trade_no: 'order-one', money: 10 }],
}

const template: InvoiceTemplate = {
  id: 10,
  name: 'Main company',
  is_default: true,
  title_type: 'company',
  title: pending.title,
  tax_id: pending.tax_id,
  email: pending.email,
  invoice_address: '',
  invoice_phone: '',
  bank_name: '',
  bank_account: '',
}

it('lets administrators mark a paid order as invoiced from invoice management', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          {
            id: 'topup:10',
            topup_id: 10,
            type: 'online_topup',
            reference: 'invoice-order-10',
            user_id: 8,
            username: 'invoice-owner',
            display_name: 'Invoice Owner',
            payment_method: 'stripe',
            payment_provider: 'stripe',
            quota: 1000,
            money: 10,
            status: 'success',
            created_at: 1,
            invoice_status: 0,
            invoiced_at: 0,
            invoiced_by: 0,
            invoice_returned_at: 0,
            invoice_returned_by: 0,
            invoice_eligible: true,
            refund_supported: false,
            excluded_from_stats: false,
          },
        ],
        total: 1,
      },
    },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: null },
  })
  renderInvoice(<InvoiceOrderManagement />)

  expect(await screen.findByText('invoice-order-10')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Mark as invoiced' }))
  await user.click(screen.getByRole('button', { name: 'Confirm invoice' }))

  await waitFor(() => {
    expect(put).toHaveBeenCalledWith('/api/user/topup/10/invoice', {
      action: 'issue',
      type: 'online_topup',
    })
  })
  expect(get).toHaveBeenCalledWith('/api/user/topup/stats', {
    params: expect.objectContaining({ types: 'online_topup,redemption' }),
  })
})

it('keeps individual and bulk invoice actions accessible after collapsing mobile filters', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === '(max-width: 640px)' || media(query).matches,
  }))
  const user = userEvent.setup()
  const order = {
    id: 'payment-4',
    topup_id: 4,
    invoice_eligible: true,
    type: 'online_topup',
    status: 'success',
    money: 10,
    user_id: 8,
    reference: 'PAY'.repeat(40),
    invoice_status: 1,
    created_at: 1,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [
          order,
          {
            ...order,
            id: 'excluded',
            reference: 'excluded',
            invoice_eligible: false,
            invoice_status: 0,
          },
        ],
        total: 2,
      },
    },
  })
  renderInvoice(<InvoiceOrderManagement />)
  const action = await screen.findByRole('button', { name: 'Return invoice' })
  await user.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  expect(action).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Mark as invoiced' })
  ).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: 'Select row 1' }))
  const bulk = within(screen.getByRole('toolbar'))
  expect(bulk.getByRole('button', { name: 'Mark as invoiced' })).toBeDisabled()
  await user.click(bulk.getByRole('button', { name: 'Return invoice' }))
  const dialog = within(screen.getByRole('alertdialog'))
  expect(dialog.getByRole('button', { name: 'Confirm return' })).toBeDisabled()
  await user.click(dialog.getByRole('checkbox'))
  expect(dialog.getByRole('button', { name: 'Confirm return' })).toBeEnabled()
})

it('searches admin applications by applicant, keyword and date range and resets all filters', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            ...pending,
            username: 'invoice-owner',
            display_name: 'Invoice Applicant',
          },
        ],
      },
    },
  })
  renderInvoice(<InvoiceRequestList admin />)
  expect(await screen.findByText('Invoice Applicant')).toBeVisible()
  await user.type(
    screen.getByRole('textbox', { name: 'Search invoice applications' }),
    'TAX123'
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Search users by ID or name...' }),
    'invoice-owner'
  )
  await user.click(screen.getByRole('button', { name: 'Date Range' }))
  await user.click(screen.getByRole('button', { name: '7 Days' }))
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/invoices', {
      params: expect.objectContaining({
        keyword: 'TAX123',
        user: 'invoice-owner',
        status: 'pending',
        start_timestamp: expect.any(Number),
        end_timestamp: expect.any(Number),
        p: 1,
      }),
    })
  )
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/invoices', {
      params: { p: 1, page_size: 10, status: '' },
    })
  )
  expect(
    screen.getByRole('textbox', { name: 'Search invoice applications' })
  ).toHaveValue('')
  expect(screen.getByRole('button', { name: 'Date Range' })).toBeVisible()
})

it('keeps selected orders when filtering eligible orders by date only', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [{ id: 2, trade_no: 'order-two', money: 20 }],
      },
    },
  })
  const onChange = vi.fn()
  renderInvoice(
    <InvoiceOrderPicker
      selected={[{ id: 1, trade_no: 'order-one', money: 10 }]}
      onChange={onChange}
      disabled={false}
    />
  )
  expect(
    screen.queryByRole('textbox', { name: 'Order Number' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Date Range' }))
  await user.click(screen.getByRole('button', { name: 'Today' }))
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/invoices/eligible', {
      params: expect.objectContaining({
        start_timestamp: expect.any(Number),
        end_timestamp: expect.any(Number),
      }),
    })
  )
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-two' })
  )
  expect(onChange).toHaveBeenLastCalledWith([
    { id: 1, trade_no: 'order-one', money: 10 },
    { id: 2, trade_no: 'order-two', money: 20 },
  ])
})

it('disables completion during upload and retains the uploaded file when issuing', async () => {
  const user = userEvent.setup()
  let completeUpload: (response: unknown) => void = () => {}
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        completeUpload = resolve
      })
  )
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: pending } })
  renderInvoice(
    <InvoiceProcessDialog request={pending} action='issued' onClose={vi.fn()} />
  )
  const fields = screen.getByRole('region', { name: 'Invoice details' })
  expect(fields).toHaveClass('min-h-0', 'overflow-y-auto')
  expect(fields).not.toContainElement(
    screen.getByRole('button', { name: 'Confirm' })
  )
  expect(fields).not.toContainElement(
    screen.getByRole('button', { name: 'Cancel' })
  )
  expect(screen.getByRole('switch', { name: 'Send to email' })).toBeChecked()
  const file = new File(['%PDF-1.7 invoice'], 'invoice.pdf', {
    type: 'application/pdf',
  })
  await user.upload(screen.getByLabelText('Invoice file'), file)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
  )
  expect(post).toHaveBeenCalledWith(
    '/api/user/invoices/4/file',
    expect.any(FormData),
    expect.objectContaining({ onUploadProgress: expect.any(Function) })
  )
  expect((post.mock.calls[0][1] as FormData).get('file')).toBe(file)
  const progress = screen.getByRole('progressbar', { name: 'Upload progress' })
  expect(progress).not.toHaveAttribute('aria-valuenow')
  expect(screen.getByText('invoice.pdf')).toBeVisible()
  const onProgress = post.mock.calls[0][2]?.onUploadProgress
  act(() => onProgress?.({ loaded: 50, total: 200 } as AxiosProgressEvent))
  expect(progress).toHaveAttribute('aria-valuenow', '25')
  expect(screen.getByText('25%')).toBeVisible()
  act(() => onProgress?.({ loaded: 199, total: 200 } as AxiosProgressEvent))
  expect(progress).toHaveAttribute('aria-valuenow', '99')
  expect(
    screen.queryByText('Upload complete. Recognizing invoice...')
  ).not.toBeInTheDocument()
  act(() => onProgress?.({ loaded: 200, total: 200 } as AxiosProgressEvent))
  expect(progress).toHaveAttribute('aria-valuenow', '100')
  expect(
    screen.getByText('Upload complete. Recognizing invoice...')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
  expect(screen.getByLabelText('Invoice file')).toBeDisabled()
  completeUpload({
    data: {
      success: true,
      data: {
        invoice_url: 'invoice-file:stored.pdf',
        invoice_number: '12345678901234567890',
      },
    },
  })
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  )
  expect(
    screen.queryByLabelText('Invoice file', { selector: 'input[type="file"]' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Preview invoice' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Replace invoice file' })
  ).toBeEnabled()
  expect(
    screen.queryByLabelText('Invoice link (HTTPS, optional)')
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/user/invoices/4',
      expect.objectContaining({
        invoice_number: '12345678901234567890',
        invoice_url: '',
        send_email: true,
      })
    )
  )
})

it('lets administrators remove an uploaded invoice before completing the application', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        invoice_url: 'invoice-file:stored.pdf',
        invoice_number: '12345678901234567890',
      },
    },
  })
  const del = vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: null },
  })
  renderInvoice(
    <InvoiceProcessDialog request={pending} action='issued' onClose={vi.fn()} />
  )

  await user.upload(
    screen.getByLabelText('Invoice file'),
    new File(['%PDF-1.7 invoice'], 'invoice.pdf', { type: 'application/pdf' })
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Delete invoice file' })
    ).toBeVisible()
  )
  await user.click(screen.getByRole('button', { name: 'Delete invoice file' }))
  const deleteDialog = screen.getByRole('alertdialog', {
    name: 'Delete invoice file?',
  })
  expect(deleteDialog).toBeVisible()
  await user.click(within(deleteDialog).getByRole('button', { name: 'Delete' }))

  await waitFor(() =>
    expect(del).toHaveBeenCalledWith('/api/user/invoices/4/file')
  )
  expect(screen.getByLabelText('Invoice file')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Delete invoice file' })
  ).not.toBeInTheDocument()
})

it('shows invoice file replacement and deletion in pending application details', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [{ ...pending, invoice_url: 'invoice-file:stored.pdf' }],
      },
    },
  })
  const del = vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: null },
  })
  renderInvoice(<InvoiceRequestList admin />)

  await user.click(await screen.findByRole('button', { name: 'View details' }))
  expect(
    screen.getByRole('button', { name: 'Replace invoice file' })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Delete invoice file' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Download invoice' })).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Delete invoice file' }))
  const dialog = screen.getByRole('alertdialog', {
    name: 'Delete invoice file?',
  })
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

  await waitFor(() =>
    expect(del).toHaveBeenCalledWith('/api/user/invoices/4/file')
  )
  expect(screen.getByLabelText('Invoice file')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Replace invoice file' })
  ).not.toBeInTheDocument()
})

it('offers issued invoice download and sends mail without accepting a destination override', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            ...pending,
            status: 'issued',
            invoice_url: 'invoice-file:stored.pdf',
          },
        ],
      },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValue(new Error('delivery unavailable'))
  renderInvoice(<InvoiceRequestList admin={false} />)
  await user.click(await screen.findByRole('button', { name: 'View details' }))
  expect(screen.getByRole('button', { name: 'Download invoice' })).toBeVisible()
  expect(
    screen.queryByLabelText('Invoice file', { selector: 'input[type="file"]' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Send to email' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/user/invoices/4/email')
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Send to email' })).toBeEnabled()
  )
  post.mockResolvedValue({ data: { success: true, data: null } })
  await user.click(screen.getByRole('button', { name: 'Send to email' }))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(
    await screen.findByRole('button', { name: 'Resend to email' })
  ).toBeEnabled()
})

it.each(['application/pdf', 'image/png'])(
  'previews an issued %s without an editable file picker and revokes the preview URL',
  async (type) => {
    const user = userEvent.setup()
    const file = new Blob(['invoice'], { type })
    const createURL = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:invoice-preview')
    const revokeURL = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {})
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (String(url).endsWith('/file')) {
        return {
          data: file,
          headers: {
            'content-disposition':
              "attachment; filename*=utf-8''%E7%A4%BA%E4%BE%8B%E5%85%AC%E5%8F%B8.pdf",
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            total: 1,
            items: [
              {
                ...pending,
                status: 'issued',
                email_sent_at: 3,
                processed_at: 2,
                invoice_url: 'invoice-file:stored.pdf',
              },
            ],
          },
        },
      }
    })
    const view = renderInvoice(<InvoiceRequestList admin />)
    await user.click(
      await screen.findByRole('button', { name: 'View details' })
    )
    expect(
      screen.queryByLabelText('Invoice file', {
        selector: 'input[type="file"]',
      })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Replace invoice file' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Resend to email' })
    ).toBeEnabled()
    expect(screen.getByText(/Review time:/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Preview invoice' }))
    const preview =
      type === 'application/pdf'
        ? await screen.findByTitle('Preview invoice')
        : await screen.findByRole('img', { name: 'Preview invoice' })
    expect(preview).toHaveAttribute(
      type === 'application/pdf' ? 'data' : 'src',
      'blob:invoice-preview'
    )
    expect(createURL).toHaveBeenCalledWith(file)
    await user.click(screen.getByRole('button', { name: 'Enlarge preview' }))
    const enlarged = await screen.findByRole('dialog', {
      name: 'Preview invoice',
    })
    await user.click(within(enlarged).getByRole('button', { name: 'Close' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Preview invoice' })
      ).not.toBeInTheDocument()
    )
    expect(
      screen.getByRole('button', { name: 'Resend to email' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Enlarge preview' })
    ).toHaveFocus()
    view.unmount()
    expect(revokeURL).toHaveBeenCalledWith('blob:invoice-preview')
  }
)

it('downloads the invoice using the title filename returned by the server', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: new Blob(['invoice'], { type: 'application/pdf' }),
    headers: {
      'content-disposition':
        "attachment; filename*=utf-8''%E7%A4%BA%E4%BE%8B%E5%85%AC%E5%8F%B8.pdf",
    },
  })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:download')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  let filename = ''
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    filename = this.download
  })
  vi.useFakeTimers()
  try {
    await downloadInvoiceFile(4)
    expect(filename).toBe('示例公司.pdf')
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:download')
  } finally {
    vi.useRealTimers()
  }
})

it('loads administrator notification recipients and saves the selected administrators', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        user_ids: [],
        administrators: [
          { id: 7, username: 'admin', display_name: 'Billing Admin' },
        ],
      },
    },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: null } })
  renderInvoice(<InvoiceNotificationDialog />)
  await user.click(
    screen.getByRole('button', { name: 'Notification settings' })
  )
  await user.click(
    await screen.findByRole('combobox', { name: 'Select administrators' })
  )
  await user.click(
    await screen.findByRole('option', { name: 'Billing Admin (admin · #7)' })
  )
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/user/invoices/notifications', {
      user_ids: [7],
    })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
})

it('aligns the application sections and prominently explains the minimum when no orders are selected', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 0, items: [] } },
  })
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 1000)
  await screen.findByText('No eligible orders')
  expect(
    screen.queryByRole('button', { name: 'Go to next page' })
  ).not.toBeInTheDocument()
  const warning = screen.getByRole('alert')
  expect(warning).toHaveTextContent('Minimum invoice amount: 1,000')
  expect(warning).toHaveClass('font-medium', 'text-amber-700')
  expect(warning).not.toHaveClass('bg-destructive/10', 'border-destructive/30')
  expect(warning.closest('[data-slot="alert"]')).toBeNull()
  expect(screen.getByRole('region', { name: 'Invoice details' })).toHaveClass(
    'rounded-xl',
    'border'
  )
  expect(screen.getByRole('dialog')).toHaveClass(
    'sm:max-w-[min(1120px,calc(100vw-3rem))]'
  )
  expect(screen.getByRole('region', { name: 'Select orders' })).toHaveClass(
    'flex',
    'flex-col',
    'rounded-xl',
    'border'
  )
  expect(
    screen.getByRole('region', { name: 'Select orders' }).closest('form')
  ).not.toHaveClass('items-start')
  expect(screen.getByText('No eligible orders').closest('td')).toHaveClass(
    'h-64'
  )
  expect(
    screen.getByRole('button', { name: 'Submit invoice application' })
  ).toBeDisabled()
})

it('keeps selections across pages and submits all selected orders with validated company details', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => {
    const params = config?.params
    const secondPage =
      typeof params === 'object' &&
      params !== null &&
      'p' in params &&
      params.p === 2
    return {
      data: {
        success: true,
        data: {
          total: 11,
          items: secondPage
            ? [{ id: 11, trade_no: 'order-eleven', money: 20.1 }]
            : [
                {
                  id: 1,
                  trade_no: 'order-one',
                  money: 10.25,
                  payment_method: 'alipay',
                  status: 'success',
                  create_time: 1793110000,
                  complete_time: 1793110060,
                },
              ],
        },
      },
    }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: pending } })
  const submitted = vi.fn()
  renderInvoice(<InvoiceApplicationForm onSubmitted={submitted} />)
  expect(
    screen.getByRole('button', { name: 'Submit invoice application' })
  ).toBeDisabled()
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  expect(screen.queryByText('Alipay')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Payment Method' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Order status' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('columnheader', { name: 'Payment time' })
  ).toBeVisible()
  expect(
    screen.queryByRole('columnheader', { name: 'Completion time' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByText(
      'Select paid top-up orders to request an invoice. Up to 100 orders per application.'
    )
  ).not.toBeInTheDocument()
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent('10.25')
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-eleven' })
  )
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent('30.35')
  expect(screen.getByText('Selected orders: 2')).toBeVisible()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select order order-eleven' })
  )
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent('10.25')
  await user.click(
    screen.getByRole('checkbox', { name: 'Select order order-eleven' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  expect(await screen.findAllByRole('alert')).not.toHaveLength(0)
  expect(post).not.toHaveBeenCalled()
  await user.type(screen.getByLabelText('Invoice title'), 'Example Company')
  await user.type(screen.getByLabelText('Tax identification number'), 'TAX123')
  await user.type(screen.getByLabelText('Invoice email'), 'billing@example.com')
  await user.click(
    screen.getByRole('button', { name: 'Optional invoice details' })
  )
  await user.type(
    screen.getByLabelText('Invoice address'),
    '  12 Main Street  '
  )
  await user.type(screen.getByLabelText('Invoice phone number'), '123456')
  await user.type(screen.getByLabelText('Bank name'), 'Example Bank')
  await user.type(screen.getByLabelText('Bank account number'), '0012345')
  const optionalDetails = screen.getByRole('button', {
    name: 'Optional invoice details',
  })
  expect(optionalDetails).toHaveAttribute('aria-expanded', 'true')
  await user.click(optionalDetails)
  expect(optionalDetails).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByLabelText('Bank account number')).not.toBeVisible()
  await user.keyboard('{Enter}')
  expect(optionalDetails).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByLabelText('Bank account number')).toHaveValue('0012345')

  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() => expect(submitted).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith(
    '/api/user/invoices',
    expect.objectContaining({
      order_ids: [1, 11],
      title_type: 'company',
      title: 'Example Company',
      tax_id: 'TAX123',
      email: 'billing@example.com',
      invoice_address: '12 Main Street',
      invoice_phone: '123456',
      bank_name: 'Example Bank',
      bank_account: '0012345',
    })
  )
})

it('retains company invoice input and selection when submission fails', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            id: 1,
            trade_no: 'order-one',
            money: 10,
            payment_method: 'alipay',
            status: 'success',
            create_time: 1793110000,
            complete_time: 1793110060,
          },
        ],
      },
    },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: false,
      message: 'An order already has a pending invoice application',
    },
  })
  const submitted = vi.fn()
  renderInvoice(<InvoiceApplicationForm onSubmitted={submitted} />)
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  expect(
    screen.queryByRole('combobox', { name: 'Invoice title type' })
  ).not.toBeInTheDocument()
  await user.type(screen.getByLabelText('Invoice title'), 'Alice')
  await user.type(screen.getByLabelText('Tax identification number'), 'TAX123')
  await user.type(screen.getByLabelText('Invoice email'), 'alice@example.com')
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() => expect(post).toHaveBeenCalledOnce())
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Submit invoice application' })
    ).toBeEnabled()
  )
  expect(submitted).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Invoice title')).toHaveValue('Alice')
  expect(
    screen.getByRole('checkbox', { name: 'Select order order-one' })
  ).toBeChecked()
})

it('requires a rejection reason and sends the administrator decision', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 1, items: [pending] } },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: { ...pending, status: 'rejected' } },
  })
  renderInvoice(<InvoiceRequestList admin />)
  await user.click(await screen.findByRole('button', { name: 'View details' }))
  await user.click(
    await screen.findByRole('button', { name: 'Reject application' })
  )
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled()
  await user.type(
    within(dialog).getByLabelText('Rejection reason'),
    'Please correct the title'
  )
  await user.click(within(dialog).getByRole('button', { name: 'Confirm' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/user/invoices/4', {
      status: 'rejected',
      invoice_number: '',
      invoice_url: '',
      note: 'Please correct the title',
      send_email: false,
    })
  )
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

it('requires an invoice number and a safe optional link before completing invoicing', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 1, items: [pending] } },
  })
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: { ...pending, status: 'issued' } },
  })
  renderInvoice(<InvoiceRequestList admin />)
  await user.click(await screen.findByRole('button', { name: 'View details' }))
  await user.click(
    await screen.findByRole('button', { name: 'Complete invoicing' })
  )
  const dialog = screen.getByRole('alertdialog')
  const confirm = within(dialog).getByRole('button', { name: 'Confirm' })
  expect(confirm).toBeDisabled()
  await user.type(within(dialog).getByLabelText('Invoice number'), 'INV-001')
  await user.type(
    within(dialog).getByLabelText('Invoice link (HTTPS, optional)'),
    'javascript:alert(1)'
  )
  expect(confirm).toBeDisabled()
  await user.clear(
    within(dialog).getByLabelText('Invoice link (HTTPS, optional)')
  )
  expect(confirm).toBeDisabled()
  await user.click(
    within(dialog).getByRole('switch', { name: 'Send to email' })
  )
  await user.click(confirm)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/user/invoices/4', {
      status: 'issued',
      invoice_number: 'INV-001',
      invoice_url: '',
      note: '',
      send_email: false,
    })
  )
})

it('shows personal processing results without administrator actions', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            ...pending,
            status: 'issued',
            invoice_number: 'INV-001',
            invoice_url: 'https://example.com/invoice',
            process_note: 'Sent by email',
            processed_at: 2,
          },
        ],
      },
    },
  })
  renderInvoice(<InvoiceRequestList admin={false} />)
  await userEvent
    .setup()
    .click(await screen.findByRole('button', { name: 'View details' }))
  expect(
    await screen.findByRole('link', { name: 'View invoice' })
  ).toHaveAttribute('href', 'https://example.com/invoice')
  expect(screen.getByText('Processing note: Sent by email')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Complete invoicing' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Reject application' })
  ).not.toBeInTheDocument()
})

it('shows an error with retry, then an empty state after a successful retry', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      data: { success: true, data: { total: 0, items: [] } },
    })
  renderInvoice(<InvoiceRequestList admin={false} />)
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No invoice applications')).toBeVisible()
})

it('opens an application dialog from the list and restores the list after submission', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: {
        total: 1,
        items:
          url === '/api/user/invoices/eligible'
            ? [
                {
                  id: 1,
                  trade_no: 'order-one',
                  money: 10,
                  payment_method: 'alipay',
                  status: 'success',
                  create_time: 1793110000,
                  complete_time: 1793110060,
                },
              ]
            : [pending],
      },
    },
  }))
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: pending },
  })
  renderInvoice()
  const title = await screen.findByRole('heading', {
    name: 'Invoice applications',
  })
  expect(title).toBeVisible()
  expect(title.querySelector('svg, img')).toBeNull()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Invoice title')).not.toBeInTheDocument()
  expect(
    screen.queryByText(
      'Select paid orders, submit invoice details, and track progress.'
    )
  ).not.toBeInTheDocument()
  await user.click(
    await screen.findByRole('button', { name: 'Request invoice' })
  )
  expect(
    await screen.findByRole('dialog', { name: 'Request invoice' })
  ).toBeVisible()
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  await user.type(screen.getByLabelText('Invoice title'), 'Example Company')
  await user.type(screen.getByLabelText('Tax identification number'), 'TAX123')
  await user.type(screen.getByLabelText('Invoice email'), 'billing@example.com')
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Request invoice' })
    ).not.toBeInTheDocument()
  )
  expect(
    await screen.findByRole('cell', { name: /Example Company/ })
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Complete invoicing' })
  ).not.toBeInTheDocument()
})

it('opens administrator invoice applications with a separate order invoice view', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 1, items: [pending] } },
  })
  renderInvoice(<InvoicesPage admin />)
  const title = screen.getByRole('heading', { name: 'Invoice management' })
  expect(title.querySelector('svg, img')).toBeNull()
  const settings = screen.getByRole('button', { name: 'Invoice settings' })
  const actions = settings.parentElement
  if (!actions) throw new Error('Invoice settings actions are missing')
  expect(actions).toHaveClass('flex-wrap', 'gap-2')
  expect(actions).not.toHaveClass('sm:gap-x-4')
  expect(
    within(actions).getByRole('button', { name: 'Email templates' })
  ).toBeVisible()
  expect(
    within(actions).getByRole('button', { name: 'Notification settings' })
  ).toBeVisible()
  expect(
    within(actions).getByRole('button', { name: 'Copy settings' })
  ).toBeVisible()
  expect(
    await screen.findByRole('button', { name: 'View details' })
  ).toBeVisible()
  expect(
    screen.getByRole('tab', { name: 'Invoice applications' })
  ).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tab', { name: 'Invoice status' })).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(get).toHaveBeenCalledWith(
    '/api/user/invoices',
    expect.objectContaining({
      params: expect.objectContaining({ status: 'pending' }),
    })
  )
})

it('clears orders selected on multiple pages without losing invoice details', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (_url, config) => {
    const params = config?.params
    const secondPage =
      typeof params === 'object' &&
      params !== null &&
      'p' in params &&
      params.p === 2
    return {
      data: {
        success: true,
        data: {
          total: 11,
          items: secondPage
            ? [{ id: 11, trade_no: 'order-eleven', money: 20 }]
            : [
                {
                  id: 1,
                  trade_no: 'order-one',
                  money: 10,
                  payment_method: 'alipay',
                  status: 'success',
                  create_time: 1793110000,
                  complete_time: 1793110060,
                },
              ],
        },
      },
    }
  })
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />)
  const orders = screen.getByRole('region', { name: 'Select orders' })
  const details = screen.getByRole('region', { name: 'Invoice details' })
  await user.type(
    within(details).getByLabelText('Invoice title'),
    'Retained title'
  )
  await user.click(
    await within(orders).findByRole('checkbox', {
      name: 'Select order order-one',
    })
  )
  await user.click(
    within(orders).getByRole('button', { name: 'Go to next page' })
  )
  await user.click(
    await within(orders).findByRole('checkbox', {
      name: 'Select order order-eleven',
    })
  )
  await user.click(
    within(orders).getByRole('button', { name: 'Clear selection' })
  )
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^0$/)
  expect(
    screen.queryByText(
      'Select 1 to 100 eligible paid orders belonging to your account'
    )
  ).not.toBeInTheDocument()
  expect(
    within(orders).getByRole('checkbox', { name: 'Select order order-eleven' })
  ).not.toBeChecked()
  expect(within(details).getByLabelText('Invoice title')).toHaveValue(
    'Retained title'
  )
  expect(
    screen.getByRole('button', { name: 'Submit invoice application' })
  ).toBeDisabled()
  await user.click(
    within(orders).getByRole('button', { name: 'Go to previous page' })
  )
  expect(
    await within(orders).findByRole('checkbox', {
      name: 'Select order order-one',
    })
  ).not.toBeChecked()
})

it('opens a selected application in a drawer and returns to the compact list', async () => {
  const user = userEvent.setup()
  const longTitle = 'Long company title '.repeat(20)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 2,
        items: [
          pending,
          { ...pending, id: 5, title: longTitle, tax_id: 'SECOND-TAX' },
        ],
      },
    },
  })
  renderInvoice(<InvoiceRequestList admin />)
  const row = await screen.findByRole('row', {
    name: new RegExp(longTitle.trim()),
  })
  expect(screen.queryByText('SECOND-TAX')).not.toBeInTheDocument()
  await user.click(within(row).getByRole('button', { name: 'View details' }))
  const drawer = screen.getByRole('dialog', {
    name: 'Application details · #5',
  })
  expect(within(drawer).getByLabelText('Invoice amount')).toHaveTextContent(
    '10'
  )
  expect(within(drawer).getByText('SECOND-TAX')).toBeVisible()
  expect(within(drawer).getByText(longTitle.trim())).toBeVisible()
  await user.click(within(drawer).getAllByRole('button', { name: 'Close' })[0])
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  await waitFor(() =>
    expect(
      within(row).getByRole('button', { name: 'View details' })
    ).toHaveFocus()
  )
})

it('disables mobile order selection while an application is being submitted', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === '(max-width: 640px)' || matchMedia(query).matches,
  }))
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { total: 1, items: [{ id: 1, trade_no: 'order-one', money: 10 }] },
    },
  })
  const onChange = vi.fn()
  renderInvoice(
    <InvoiceOrderPicker
      selected={[{ id: 1, trade_no: 'order-one', money: 10 }]}
      disabled
      onChange={onChange}
    />
  )
  const selected = await screen.findByRole('checkbox', { name: 'Select row 1' })
  expect(selected).toBeChecked()
  expect(selected).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await userEvent.setup().click(selected)
  expect(onChange).not.toHaveBeenCalled()
})

it('caps select-all at 100 orders while retaining selections from earlier pages', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 3,
        items: [100, 101, 102].map((id) => ({
          id,
          trade_no: `order-${id}`,
          money: 10,
        })),
      },
    },
  })
  const selected = Array.from({ length: 99 }, (_, index) => ({
    id: index + 1,
    trade_no: `order-${index + 1}`,
    money: 10,
  }))
  const onChange = vi.fn()
  renderInvoice(
    <InvoiceOrderPicker
      selected={selected}
      disabled={false}
      onChange={onChange}
    />
  )
  await userEvent
    .setup()
    .click(await screen.findByRole('checkbox', { name: 'Select all' }))
  expect(onChange).toHaveBeenCalledWith([
    ...selected,
    { id: 100, trade_no: 'order-100', money: 10 },
  ])
})

it('requests the chosen page size from the server when order pagination changes', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 30,
        items: [{ id: 1, trade_no: 'order-one', money: 10 }],
      },
    },
  })
  renderInvoice(
    <InvoiceOrderPicker selected={[]} disabled={false} onChange={vi.fn()} />
  )
  await screen.findByRole('checkbox', { name: 'Select order order-one' })
  await user.click(screen.getByRole('combobox'))
  await user.click(screen.getByRole('option', { name: '20' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/user/invoices/eligible', {
      params: { p: 1, page_size: 20 },
    })
  )
})

it('cancels the application dialog and restores focus without submitting', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 0, items: [] } },
  })
  const post = vi.spyOn(api, 'post')
  renderInvoice()
  const trigger = screen.getByRole('button', { name: 'Request invoice' })
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: 'Request invoice' })
  await user.type(
    within(dialog).getByLabelText('Invoice title'),
    'Unsaved title'
  )
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  await waitFor(() => expect(trigger).toHaveFocus())
  expect(post).not.toHaveBeenCalled()
  await user.click(trigger)
  expect(await screen.findByLabelText('Invoice title')).toHaveValue('')
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^0$/)
})

it('lets applicants choose an invoice template without reusing orders or remarks', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/templates'
          ? [
              template,
              {
                ...template,
                id: 11,
                name: 'Other company',
                title: 'Other Ltd',
                tax_id: 'OTHER',
                email: 'other@example.com',
                is_default: false,
              },
            ]
          : { total: 0, items: [] },
    },
  }))
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 0, null)
  const templates = await screen.findByRole('combobox', {
    name: 'Invoice template',
  })
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
  expect(templates).toHaveTextContent('Main company (Default)')
  expect(templates).toHaveAttribute('aria-expanded', 'false')
  await user.click(templates)
  expect(templates).toHaveAttribute('aria-expanded', 'true')
  const options = await screen.findByRole('listbox')
  expect(
    within(options).getByRole('option', { name: 'Main company (Default)' })
  ).toHaveAttribute('aria-selected', 'true')
  await user.click(
    within(options).getByRole('option', { name: 'Other company' })
  )
  expect(templates).toHaveTextContent('Other company')
  expect(templates).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByLabelText('Invoice title')).toHaveValue('Other Ltd')
  expect(screen.getByLabelText('Tax identification number')).toHaveValue(
    'OTHER'
  )
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'other@example.com'
  )
  expect(screen.getByLabelText('Remarks')).toHaveValue('')
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^0$/)
  templates.focus()
  await user.keyboard('{ArrowDown}')
  await screen.findByRole('listbox')
  await user.keyboard('{Home}{Enter}')
  expect(templates).toHaveTextContent('No template')
  expect(screen.getByLabelText('Invoice title')).toHaveValue('')
})

it('reuses the default invoice template after reopening without reusing orders or remarks', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    id: 8,
    username: 'owner',
    role: 1,
    email: 'bound@example.com',
  })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/templates'
          ? [
              {
                ...template,
                invoice_address: '12 Main Street',
                invoice_phone: '123456',
                bank_name: 'Example Bank',
                bank_account: '0012345',
              },
            ]
          : { total: 0, items: [] },
    },
  }))
  renderInvoice(undefined, 0, null)
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
  expect(screen.getByLabelText('Tax identification number')).toHaveValue(
    pending.tax_id
  )
  expect(screen.getByLabelText('Invoice email')).toHaveValue(pending.email)
  await user.click(
    screen.getByRole('button', { name: 'Optional invoice details' })
  )
  for (const [label, value] of [
    ['Invoice address', '12 Main Street'],
    ['Invoice phone number', '123456'],
    ['Bank name', 'Example Bank'],
    ['Bank account number', '0012345'],
  ]) {
    expect(screen.getByLabelText(label)).toHaveValue(value)
  }
  expect(screen.getByLabelText('Remarks')).toHaveValue('')
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^0$/)
  expect(get).toHaveBeenCalledWith('/api/user/invoices/templates')
  await user.clear(screen.getByLabelText('Invoice title'))
  await user.type(screen.getByLabelText('Invoice title'), 'Unsaved change')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
})

it('keeps typed details and selected orders when templates arrive late', async () => {
  const user = userEvent.setup()
  let resolveHistory!: (value: unknown) => void
  const history = new Promise((resolve) => {
    resolveHistory = resolve
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/invoices/templates') return history
    return {
      data: { success: true, data: { total: 1, items: [pending.orders[0]] } },
    }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: pending } })
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 0, null)
  expect(
    screen.getByRole('combobox', { name: 'Invoice template' })
  ).toBeDisabled()
  await user.type(screen.getByLabelText('Invoice title'), 'New Company')
  await user.type(screen.getByLabelText('Invoice email'), 'new@example.com')
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  await user.type(screen.getByLabelText('Remarks'), 'Current application')
  await act(async () =>
    resolveHistory({
      data: { success: true, data: [template] },
    })
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Tax identification number')).toHaveValue(
      pending.tax_id
    )
  )
  expect(
    screen.getByRole('combobox', { name: 'Invoice template' })
  ).toBeEnabled()
  expect(screen.getByLabelText('Invoice title')).toHaveValue('New Company')
  expect(screen.getByLabelText('Invoice email')).toHaveValue('new@example.com')
  expect(screen.getByLabelText('Remarks')).toHaveValue('Current application')
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^10$/)
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/user/invoices',
      expect.objectContaining({
        order_ids: [1],
        title: 'New Company',
        email: 'new@example.com',
        remark: 'Current application',
      })
    )
  )
})

it('keeps the saved default unchanged after submitting temporary edits and remounting', async () => {
  const user = userEvent.setup()
  let latest = pending
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/templates'
          ? [template]
          : {
              total: 1,
              items:
                url === '/api/user/invoices/eligible'
                  ? [pending.orders[0]]
                  : [latest],
            },
    },
  }))
  vi.spyOn(api, 'post').mockImplementation(async (_url, body) => {
    latest = { ...pending, ...(body as Partial<InvoiceRequest>), id: 5 }
    return { data: { success: true, data: latest } }
  })
  const page = renderInvoice(undefined, 0, null)
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
  await user.clear(screen.getByLabelText('Invoice title'))
  await user.type(screen.getByLabelText('Invoice title'), 'Updated Company')
  await user.clear(screen.getByLabelText('Invoice email'))
  await user.type(screen.getByLabelText('Invoice email'), 'updated@example.com')
  await user.type(screen.getByLabelText('Remarks'), 'One-time note')
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  expect(screen.getByLabelText('Invoice email')).toHaveValue(pending.email)
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^0$/)
  expect(screen.getByLabelText('Remarks')).toHaveValue('')
  page.unmount()
  renderInvoice(undefined, 0, null)
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
  expect(screen.getByLabelText('Invoice email')).toHaveValue(pending.email)
})

it('does not reuse another account’s invoice details when the current user changes', async () => {
  const user = userEvent.setup()
  useAuthStore.getState().auth.setUser({
    id: 8,
    username: 'owner',
    role: 1,
    email: 'owner@example.com',
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/invoices/templates') {
      const items =
        useAuthStore.getState().auth.user?.id === 8 ? [template] : []
      return { data: { success: true, data: items } }
    }
    return { data: { success: true, data: { total: 0, items: [] } } }
  })
  renderInvoice(undefined, 0, null)
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue(pending.title)
  )
  act(() =>
    useAuthStore.getState().auth.setUser({
      id: 9,
      username: 'other',
      role: 1,
      email: 'other@example.com',
    })
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice title')).toHaveValue('')
  )
  expect(screen.getByLabelText('Tax identification number')).toHaveValue('')
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'other@example.com'
  )
})

it('allows manual invoice entry when templates fail and retries without overwriting edits', async () => {
  const user = userEvent.setup()
  let failed = true
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/invoices/templates') {
      if (failed) throw new Error('History unavailable')
      return { data: { success: true, data: [template] } }
    }
    return {
      data: { success: true, data: { total: 1, items: [pending.orders[0]] } },
    }
  })
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 0, null)
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  await user.type(screen.getByLabelText('Invoice title'), 'Manual Company')
  await user.type(screen.getByLabelText('Tax identification number'), 'MANUAL')
  await user.type(screen.getByLabelText('Invoice email'), 'manual@example.com')
  expect(
    screen.getByRole('button', { name: 'Submit invoice application' })
  ).toBeEnabled()
  failed = false
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument()
  )
  expect(screen.getByLabelText('Invoice title')).toHaveValue('Manual Company')
  expect(screen.getByLabelText('Tax identification number')).toHaveValue(
    'MANUAL'
  )
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'manual@example.com'
  )
})

it('saves current details as a template without submitting orders and retains input after save failure', async () => {
  const user = userEvent.setup()
  let templates: InvoiceTemplate[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/templates'
          ? templates
          : { total: 1, items: [pending.orders[0]] },
    },
  }))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockImplementation(async (_url, body) => {
      const saved = { ...(body as InvoiceTemplate), id: 12, is_default: true }
      templates = [saved]
      return { data: { success: true, data: saved } }
    })
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 0, null)
  await user.click(
    screen.getByRole('button', { name: 'Save as invoice template' })
  )
  expect(
    screen.queryByRole('dialog', { name: 'Save invoice template' })
  ).not.toBeInTheDocument()
  await user.type(screen.getByLabelText('Invoice title'), 'Current Company')
  await user.type(screen.getByLabelText('Tax identification number'), 'CURRENT')
  await user.type(screen.getByLabelText('Invoice email'), 'current@example.com')
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select order order-one' })
  )
  await user.type(screen.getByLabelText('Remarks'), 'Current note')
  await user.click(
    screen.getByRole('button', { name: 'Save as invoice template' })
  )
  const editor = await screen.findByRole('dialog', {
    name: 'Save invoice template',
  })
  const name = within(editor).getByLabelText('Template name')
  expect(name).toHaveValue('Current Company')
  await user.clear(name)
  await user.type(name, 'Saved company')
  await user.click(
    within(editor).getByRole('checkbox', { name: 'Set as default' })
  )
  await user.click(within(editor).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(within(editor).getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  expect(name).toHaveValue('Saved company')
  await user.click(within(editor).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Save invoice template' })
    ).not.toBeInTheDocument()
  )
  expect(post).toHaveBeenLastCalledWith('/api/user/invoices/templates', {
    name: 'Saved company',
    is_default: true,
    title_type: 'company',
    title: 'Current Company',
    tax_id: 'CURRENT',
    email: 'current@example.com',
    invoice_address: '',
    invoice_phone: '',
    bank_name: '',
    bank_account: '',
  })
  expect(
    screen.getByRole('combobox', { name: 'Invoice template' })
  ).toHaveTextContent('Saved company (Default)')
  expect(screen.getByLabelText('Invoice amount')).toHaveTextContent(/^10$/)
  expect(screen.getByLabelText('Remarks')).toHaveValue('Current note')
})

it('edits a saved invoice template and changes the default explicitly', async () => {
  const user = userEvent.setup()
  let templates = [
    template,
    { ...template, id: 11, name: 'Branch', is_default: false },
  ]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: templates },
  }))
  const put = vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
    const id = Number(String(url).split('/').at(-1))
    const saved = { ...(body as InvoiceTemplate), id }
    templates = templates.map((item) =>
      item.id === id
        ? saved
        : { ...item, is_default: saved.is_default ? false : item.is_default }
    )
    return { data: { success: true, data: saved } }
  })
  renderInvoice(<InvoiceTemplatesDialog />, 0, null)
  await user.click(screen.getByRole('button', { name: 'Invoice templates' }))
  const branch = await screen.findByRole('listitem', { name: 'Branch' })
  await user.click(within(branch).getByRole('button', { name: 'Edit' }))
  const editor = await screen.findByRole('dialog', {
    name: 'Edit invoice template',
  })
  await user.clear(within(editor).getByLabelText('Invoice title'))
  await user.type(within(editor).getByLabelText('Invoice title'), 'Branch Ltd')
  await user.click(within(editor).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Edit invoice template' })
    ).not.toBeInTheDocument()
  )
  expect(await screen.findByText('Branch Ltd')).toBeVisible()
  await user.click(
    within(branch).getByRole('button', { name: 'Set as default' })
  )
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/user/invoices/templates/11',
      expect.objectContaining({ title: 'Branch Ltd', is_default: true })
    )
  )
  await waitFor(() =>
    expect(
      within(branch).queryByRole('button', { name: 'Set as default' })
    ).not.toBeInTheDocument()
  )
  expect(within(branch).getByText('Default')).toBeVisible()
})

it('confirms template deletion and keeps the confirmation open after failure until retry succeeds', async () => {
  const user = userEvent.setup()
  let templates = [template]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: templates },
  }))
  const remove = vi
    .spyOn(api, 'delete')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Delete failed' },
    })
    .mockImplementation(async () => {
      templates = []
      return { data: { success: true, data: null } }
    })
  renderInvoice(<InvoiceTemplatesDialog />, 0, null)
  await user.click(screen.getByRole('button', { name: 'Invoice templates' }))
  await user.click(await screen.findByRole('button', { name: 'Delete' }))
  let confirmation = screen.getByRole('alertdialog')
  await user.click(within(confirmation).getByRole('button', { name: 'Cancel' }))
  expect(remove).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  confirmation = screen.getByRole('alertdialog')
  await user.click(within(confirmation).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(remove).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(
      within(confirmation).getByRole('button', { name: 'Delete' })
    ).toBeEnabled()
  )
  await user.click(within(confirmation).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('No invoice templates')).toBeVisible()
  expect(remove).toHaveBeenLastCalledWith('/api/user/invoices/templates/10')
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

it('retries loading templates and allows creation from the empty template manager', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get')
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValue({ data: { success: true, data: [] } })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: template } })
  renderInvoice(<InvoiceTemplatesDialog />, 0, null)
  await user.click(screen.getByRole('button', { name: 'Invoice templates' }))
  expect(
    screen.getByRole('button', { name: 'Add invoice template' })
  ).toBeDisabled()
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No invoice templates')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add invoice template' }))
  const editor = await screen.findByRole('dialog', {
    name: 'Save invoice template',
  })
  await user.type(
    within(editor).getByLabelText('Template name'),
    'Main company'
  )
  await user.type(
    within(editor).getByLabelText('Invoice title'),
    'Example Company'
  )
  await user.type(
    within(editor).getByLabelText('Tax identification number'),
    'TAX123'
  )
  await user.type(
    within(editor).getByLabelText('Invoice email'),
    'billing@example.com'
  )
  await user.click(within(editor).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/user/invoices/templates',
      expect.objectContaining({
        name: 'Main company',
        title: 'Example Company',
      })
    )
  )
})

it('prefills the bound email on opening, accepts edits, and resets on reopening', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/templates' ? [] : { total: 0, items: [] },
    },
  }))
  renderInvoice()
  act(() =>
    useAuthStore.getState().auth.setUser({
      id: 8,
      username: 'owner',
      role: 1,
      email: 'bound@example.com',
    })
  )
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'bound@example.com'
  )
  await user.clear(screen.getByLabelText('Invoice email'))
  await user.type(screen.getByLabelText('Invoice email'), 'custom@example.com')
  act(() =>
    useAuthStore.getState().auth.setUser({
      id: 8,
      username: 'owner',
      role: 1,
      email: 'updated@example.com',
    })
  )
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'custom@example.com'
  )
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Request invoice' }))
  expect(screen.getByLabelText('Invoice email')).toHaveValue(
    'updated@example.com'
  )
})

it('requires confirmation to withdraw, retains the dialog on failure, and refreshes statuses on success', async () => {
  const user = userEvent.setup()
  let request = pending
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data: { total: 1, items: [request] } },
  }))
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: false,
      message: 'Invoice application not found or already processed',
    },
  })
  renderInvoice(<InvoiceRequestList admin={false} />)
  expect(
    screen.queryByRole('textbox', { name: 'Search invoice applications' })
  ).not.toBeInTheDocument()
  await user.click(await screen.findByRole('button', { name: 'Withdraw' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Cancel',
    })
  )
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Withdraw' }))
  await user.click(screen.getByRole('button', { name: 'Withdraw application' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/user/invoices/4/withdraw')
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Withdraw application' })
    ).toBeEnabled()
  )
  post.mockImplementation(async () => {
    request = { ...pending, status: 'withdrawn' }
    return { data: { success: true, data: request } }
  })
  await user.click(screen.getByRole('button', { name: 'Withdraw application' }))
  expect(await screen.findByText('Withdrawn')).toBeVisible()
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(
    screen.queryByRole('button', { name: 'Withdraw' })
  ).not.toBeInTheDocument()
})

it.each([false, true])(
  'shows consistent statuses and stored invoice details (admin=%s)',
  async (admin) => {
    const user = userEvent.setup()
    const items = (['pending', 'issued', 'rejected', 'withdrawn'] as const).map(
      (status, index) => ({
        ...pending,
        id: index + 1,
        status,
        invoice_address: '12 Main Street',
        invoice_phone: '123456',
        bank_name: 'Example Bank',
        bank_account: '0012345',
      })
    )
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { total: 4, items } },
    })
    renderInvoice(<InvoiceRequestList admin={admin} />)
    expect(await screen.findByText('Withdrawn')).toBeVisible()
    for (const label of ['Awaiting invoicing', 'Invoiced', 'Rejected']) {
      expect(screen.getAllByText(label)[0]).toBeVisible()
    }
    expect(screen.queryAllByRole('button', { name: 'Withdraw' })).toHaveLength(
      admin ? 0 : 1
    )
    await user.click(screen.getAllByRole('button', { name: 'View details' })[0])
    for (const detail of [
      '12 Main Street',
      '123456',
      'Example Bank',
      '0012345',
    ]) {
      expect(screen.getByText(detail)).toBeVisible()
    }
  }
)

it('separates multiline remarks from invoice fields and preserves their original text', async () => {
  const user = userEvent.setup()
  const remark =
    'Company: Example Company\nAccount: 0012345678\nBank: Example Bank\n\nAddress: Suite 614, Building 2, Long Business Park Address'
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { total: 1, items: [{ ...pending, remark }] },
    },
  })
  renderInvoice(<InvoiceRequestList admin />)
  await user.click(await screen.findByRole('button', { name: 'View details' }))
  const remarks = screen.getByRole('region', { name: 'Remarks' })
  expect(
    within(remarks).getByRole('heading', { name: 'Remarks' })
  ).toBeVisible()
  const text = within(remarks).getByText(/Company: Example Company/)
  expect(text.textContent).toBe(remark)
  expect(text).toHaveClass(
    'whitespace-pre-wrap',
    'leading-7',
    '[overflow-wrap:anywhere]'
  )
  expect(within(remarks).queryByText('Invoice email')).not.toBeInTheDocument()
})

it('keeps issued invoice orders at their natural height inside the scrolling drawer', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            ...pending,
            status: 'issued',
            invoice_number: '26442000012479318431',
            invoice_url: 'invoice-file:ready.pdf',
            processed_at: 2,
            orders: [
              { id: 1, trade_no: 'order-one', money: 600 },
              { id: 2, trade_no: 'order-two', money: 400 },
            ],
          },
        ],
      },
    },
  })
  renderInvoice(<InvoiceRequestList admin />)
  await user.click(await screen.findByRole('button', { name: 'View details' }))
  const dialog = await screen.findByRole('dialog')
  const content = within(dialog).getByRole('region', {
    name: 'Invoice details',
  })
  expect(content).toHaveClass('block', 'overflow-y-auto', 'min-h-0')
  expect(content).not.toHaveClass('flex')
  const orders = within(content).getByRole('table')
  expect(within(orders).getAllByRole('row')).toHaveLength(3)
  expect(within(orders).getByText('order-two')).toBeVisible()
  const actions = within(content).getByRole('group', { name: 'Actions' })
  expect(actions).toHaveClass('flex', 'flex-wrap')
  expect(
    within(content).getByRole('button', { name: 'Download invoice' })
  ).toBeVisible()
  expect(
    within(actions).getByRole('button', { name: 'Send to email' })
  ).toBeVisible()
  expect(dialog.querySelector('[data-slot="sheet-footer"]')).toHaveClass(
    'shrink-0'
  )
})

it.each([false, true])(
  'copies invoice details directly from the list and from the details drawer (admin=%s)',
  async (admin) => {
    const user = userEvent.setup()
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue()
    const request = {
      ...pending,
      bank_name: 'Example Bank',
      bank_account: '0012345',
      invoice_address: '12 Main Street',
      invoice_phone: '123456',
      remark: 'Send to accounting\nThank you',
      orders: [
        { id: 1, trade_no: 'order-one', money: 600 },
        { id: 2, trade_no: 'order-two', money: 450.5 },
      ],
    }
    const items = admin ? [request] : [pending]
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { total: 1, items } },
    })
    renderInvoice(<InvoiceRequestList admin={admin} />)
    const copyButton = await screen.findByRole('button', {
      name: 'Copy invoice details',
    })
    expect(copyButton.textContent).toBe('')
    await waitFor(() => expect(copyButton).toBeEnabled())
    await user.click(copyButton)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const expected = [
      'Invoice title: Example Company',
      'Invoice title type: Company',
      'Tax identification number: TAX123',
      'Invoice email: billing@example.com',
    ]
    if (admin) {
      expected.push(
        'Invoice address: 12 Main Street',
        'Invoice phone number: 123456',
        'Bank name: Example Bank',
        'Bank account number: 0012345',
        'Invoice amount: 1,050.5',
        'Remarks: Send to accounting\nThank you'
      )
    } else {
      expected.push('Invoice amount: 10')
    }
    expect(writeText).toHaveBeenCalledWith(expected.join('\n'))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeVisible()
    writeText.mockClear()
    await user.click(screen.getByRole('button', { name: 'View details' }))
    const dialog = await screen.findByRole('dialog')
    const detailCopy = within(dialog).getByRole('button', {
      name: 'Copy invoice details',
    })
    expect(detailCopy.textContent).toBe('')
    await user.click(detailCopy)
    expect(writeText).toHaveBeenCalledWith(expected.join('\n'))
    expect(within(dialog).getByRole('button', { name: 'Copied' })).toBeVisible()
  }
)

it('edits both invoice email templates, previews without sending and restores defaults', async () => {
  const user = userEvent.setup()
  const defaults = {
    admin: { subject: 'New application', html: '<h1>{{.Title}}</h1>' },
    customer: { subject: 'Your invoice', html: '<p>{{.InvoiceNumber}}</p>' },
  }
  const saved = structuredClone(defaults)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { templates: saved, defaults } },
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async (_url, body) => {
    const input = body as { subject: string }
    return {
      data: {
        success: true,
        data: {
          subject: input.subject,
          html: '<h1>Preview company</h1><script>alert(1)</script>',
        },
      },
    }
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true, data: null } })
  renderInvoice(<InvoiceEmailTemplatesDialog />)
  await user.click(screen.getByRole('button', { name: 'Email templates' }))
  const subject = await screen.findByLabelText('Email subject')
  await user.clear(subject)
  await user.type(subject, 'Updated notification')
  await waitFor(() => expect(screen.getByTitle('Email preview')).toBeVisible())
  const frame = screen.getByTitle('Email preview')
  expect(frame).toHaveAttribute('sandbox', '')
  expect(frame.getAttribute('srcdoc')).not.toContain('<script>')
  expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy')
  await user.click(screen.getByRole('tab', { name: 'Customer invoice email' }))
  expect(subject).toHaveValue('Your invoice')
  await user.clear(subject)
  await user.type(subject, 'Changed invoice')
  await user.click(
    screen.getByRole('button', { name: 'Restore default template' })
  )
  expect(subject).toHaveValue('Your invoice')
  await user.click(
    screen.getByRole('tab', { name: 'Administrator notification' })
  )
  expect(subject).toHaveValue('Updated notification')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/user/invoices/email-templates', {
      admin: { ...defaults.admin, subject: 'Updated notification' },
      customer: defaults.customer,
    })
  )
  expect(
    post.mock.calls.every(
      (call) => call[0] === '/api/user/invoices/email-templates/preview'
    )
  ).toBe(true)
})

it('disables template saving when preview validation fails', async () => {
  const user = userEvent.setup()
  const templates = {
    admin: { subject: 'Test', html: '{{.Unknown}}' },
    customer: { subject: 'Invoice', html: '<p>Invoice</p>' },
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { templates, defaults: templates } },
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'Invalid invoice email template' },
  })
  const put = vi.spyOn(api, 'put')
  renderInvoice(<InvoiceEmailTemplatesDialog />)
  await user.click(screen.getByRole('button', { name: 'Email templates' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Invalid invoice email template'
  )
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(put).not.toHaveBeenCalled()
})

it.each([
  { amounts: [999.99], allowed: false },
  { amounts: [1000], allowed: true },
  { amounts: [1000.01], allowed: true },
  { amounts: [600, 400], allowed: true },
])(
  'requires a combined invoice amount of at least 1000 for $amounts',
  async ({ amounts, allowed }) => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          total: amounts.length,
          items: amounts.map((money, index) => ({
            id: index + 1,
            trade_no: `minimum-${index}`,
            money,
          })),
        },
      },
    })
    const user = userEvent.setup()
    renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 1000)
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select all' })
    )
    const submit = screen.getByRole('button', {
      name: 'Submit invoice application',
    })
    if (allowed) expect(submit).toBeEnabled()
    else expect(submit).toBeDisabled()
    expect(screen.getByText('Minimum invoice amount: 1,000')).toBeVisible()
  }
)

it('blocks application submission when settings fail to load and allows retry', async () => {
  let unavailable = true
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/invoices/settings') {
      if (unavailable) throw new Error('offline')
      return {
        data: {
          success: true,
          data: { minimum_amount: 1500, application_days: 90 },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          total: 1,
          items: [{ id: 1, trade_no: 'minimum-order', money: 1500 }],
        },
      },
    }
  })
  const user = userEvent.setup()
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, null)
  await user.click(await screen.findByRole('checkbox', { name: 'Select all' }))
  const submit = screen.getByRole('button', {
    name: 'Submit invoice application',
  })
  expect(submit).toBeDisabled()
  unavailable = false
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(submit).toBeEnabled())
  expect(screen.getByText('Minimum invoice amount: 1,500')).toBeVisible()
})

it('invoice management saves the minimum, keeps input after failure, and displays the saved value on reopen', async () => {
  let minimum = 1000
  let days = 90
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: { minimum_amount: minimum, application_days: days },
    },
  }))
  const put = vi
    .spyOn(api, 'put')
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementation(async (_url, input) => {
      minimum = (input as { minimum_amount: number }).minimum_amount
      days = (input as { application_days: number }).application_days
      return { data: { success: true } }
    })
  const user = userEvent.setup()
  renderInvoice(<InvoiceSettingsDialog />, null)
  await user.click(screen.getByRole('button', { name: 'Invoice settings' }))
  const amount = await screen.findByRole('spinbutton', {
    name: 'Minimum invoice amount',
  })
  expect(amount).toHaveValue(1000)
  await user.clear(amount)
  await user.type(amount, '1500.50')
  const windowDays = screen.getByRole('spinbutton', {
    name: 'Invoice application window (days)',
  })
  expect(windowDays).toHaveValue(90)
  await user.clear(windowDays)
  await user.type(windowDays, '180')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  expect(amount).toHaveValue(1500.5)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(put).toHaveBeenLastCalledWith('/api/user/invoices/settings', {
    minimum_amount: 1500.5,
    application_days: 180,
  })
  await user.click(screen.getByRole('button', { name: 'Invoice settings' }))
  expect(
    await screen.findByRole('spinbutton', { name: 'Minimum invoice amount' })
  ).toHaveValue(1500.5)
  expect(
    screen.getByRole('spinbutton', {
      name: 'Invoice application window (days)',
    })
  ).toHaveValue(180)
})

it('invoice settings reject empty, negative and overprecise amounts without saving', async () => {
  const put = vi.spyOn(api, 'put')
  const user = userEvent.setup()
  renderInvoice(<InvoiceSettingsDialog />, 1000)
  await user.click(screen.getByRole('button', { name: 'Invoice settings' }))
  const amount = screen.getByRole('spinbutton', {
    name: 'Minimum invoice amount',
  })
  for (const value of ['', '-1', '10.001']) {
    await user.clear(amount)
    if (value) await user.type(amount, value)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeVisible()
  }
})

it('an updated minimum immediately disables an application whose total is now too small', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [{ id: 1, trade_no: 'minimum-order', money: 1000 }],
      },
    },
  })
  const user = userEvent.setup()
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 1000)
  await user.click(await screen.findByRole('checkbox', { name: 'Select all' }))
  const submit = screen.getByRole('button', {
    name: 'Submit invoice application',
  })
  expect(submit).toBeEnabled()
  act(() =>
    clients[0].setQueryData(['invoices', 'settings'], {
      minimum_amount: 1500,
      application_days: 90,
    })
  )
  await waitFor(() => expect(submit).toBeDisabled())
})

it('shows the payment window and rejects fractional or negative day settings', async () => {
  const user = userEvent.setup()
  const put = vi.spyOn(api, 'put')
  renderInvoice(<InvoiceSettingsDialog />, 1000)
  await user.click(screen.getByRole('button', { name: 'Invoice settings' }))
  const days = screen.getByRole('spinbutton', {
    name: 'Invoice application window (days)',
  })
  for (const value of ['-1', '1.5', '3651']) {
    await user.clear(days)
    await user.type(days, value)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(put).not.toHaveBeenCalled()
  }
})

it('displays the 90-day payment deadline and keeps company tax identification mandatory', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [{ id: 1, trade_no: 'company-order', money: 1000 }],
      },
    },
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: pending } })
  const user = userEvent.setup()
  renderInvoice(<InvoiceApplicationForm onSubmitted={vi.fn()} />, 1000)
  expect(
    screen.getByText(
      'Apply within 90 days after payment. Orders currently invoiced or awaiting processing cannot be selected again.'
    )
  ).toBeVisible()
  expect(
    screen.queryByRole('combobox', { name: 'Invoice title type' })
  ).not.toBeInTheDocument()
  await user.click(await screen.findByRole('checkbox', { name: 'Select all' }))
  await user.type(screen.getByLabelText('Invoice title'), 'Company Ltd')
  await user.type(screen.getByLabelText('Invoice email'), 'billing@example.com')
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Tax identification number')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
  )
  expect(post).not.toHaveBeenCalled()
  await user.type(screen.getByLabelText('Tax identification number'), 'TAX123')
  await user.click(
    screen.getByRole('button', { name: 'Submit invoice application' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/user/invoices',
      expect.objectContaining({ title_type: 'company', tax_id: 'TAX123' })
    )
  )
})

it.each([false, true])(
  'reports download notification result when attachment email is off (failed=%s)',
  async (failed) => {
    const success = vi.spyOn(toast, 'success')
    const error = vi.spyOn(toast, 'error')
    const put = vi.spyOn(api, 'put').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...pending,
          status: 'issued',
          notification_sent: !failed,
          notification_failed: failed,
        },
      },
    })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderInvoice(
      <InvoiceProcessDialog
        request={{
          ...pending,
          invoice_number: 'INV-001',
          invoice_url: 'invoice-file:ready.pdf',
        }}
        action='issued'
        onClose={onClose}
      />
    )
    await user.click(screen.getByRole('switch', { name: 'Send to email' }))
    expect(
      screen.getByText(
        'The invoice attachment will not be emailed. The user will receive a notification to download it from their applications.'
      )
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(put).toHaveBeenCalledWith(
      '/api/user/invoices/4',
      expect.objectContaining({ send_email: false })
    )
    if (failed) {
      expect(error).toHaveBeenCalledWith(
        'Invoice issued, but the download notification failed. Please notify the user to download it.'
      )
    } else {
      expect(success).toHaveBeenCalledWith('Invoice download notification sent')
    }
    expect(success).not.toHaveBeenCalledWith('Invoice email sent')
  }
)

it('shows all users and statuses on the application page for an administrator', async () => {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'admin', role: 10 })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 1,
        items: [
          {
            ...pending,
            username: 'other-user',
            display_name: 'Other Applicant',
          },
        ],
      },
    },
  })
  renderInvoice(<InvoicesPage />)
  expect(await screen.findByText('Other Applicant')).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/user/invoices', {
    params: expect.objectContaining({ status: '' }),
  })
  expect(screen.getByRole('button', { name: 'Request invoice' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Notification settings' })
  ).not.toBeInTheDocument()
})

it('keeps ordinary users on their own application list', async () => {
  useAuthStore.getState().auth.setUser({ id: 8, username: 'user', role: 1 })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { total: 1, items: [pending] } },
  })
  renderInvoice(<InvoicesPage />)
  await screen.findByText('Example Company')
  expect(get).toHaveBeenCalledWith('/api/user/invoices/self', expect.anything())
  expect(get).not.toHaveBeenCalledWith('/api/user/invoices', expect.anything())
})

it('saves selected copy fields and applies them to list and drawer copy buttons', async () => {
  const user = userEvent.setup()
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/invoices/settings'
          ? {
              minimum_amount: 1000,
              application_days: 90,
              copy_fields: ['title', 'tax_id'],
            }
          : { total: 1, items: [pending] },
    },
  }))
  renderInvoice(<InvoicesPage admin />)
  await user.click(screen.getByRole('button', { name: 'Copy settings' }))
  const dialog = await screen.findByRole('dialog')
  await user.click(within(dialog).getByRole('button', { name: 'Deselect all' }))
  expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'Invoice title' })
  )
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'Tax identification number' })
  )
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/user/invoices/settings', {
      copy_fields: ['title', 'tax_id'],
    })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  await user.click(
    await screen.findByRole('button', { name: 'Copy invoice details' })
  )
  expect(writeText).toHaveBeenLastCalledWith(
    'Invoice title: Example Company\nTax identification number: TAX123'
  )
  await user.click(screen.getByRole('button', { name: 'View details' }))
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Copy invoice details',
    })
  )
  expect(writeText).toHaveBeenLastCalledWith(
    'Invoice title: Example Company\nTax identification number: TAX123'
  )
})

it('keeps copy settings open when saving fails and discards cancelled edits', async () => {
  const user = userEvent.setup()
  vi.spyOn(toast, 'error').mockReturnValue(1)
  vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: false, message: 'Save failed' },
  })
  renderInvoice(<InvoiceCopySettingsDialog />)
  await user.click(screen.getByRole('button', { name: 'Copy settings' }))
  let dialog = await screen.findByRole('dialog')
  await user.click(
    within(dialog).getByRole('checkbox', { name: 'Invoice email' })
  )
  await user.click(within(dialog).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(dialog).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Copy settings' }))
  dialog = await screen.findByRole('dialog')
  expect(
    within(dialog).getByRole('checkbox', { name: 'Invoice email' })
  ).toBeChecked()
})

it('restores saved field selections when the copy settings dialog is opened', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        minimum_amount: 1000,
        application_days: 90,
        copy_fields: ['title', 'tax_id'],
      },
    },
  })
  renderInvoice(<InvoiceCopySettingsDialog />, null)
  await user.click(screen.getByRole('button', { name: 'Copy settings' }))
  expect(
    await screen.findByRole('checkbox', { name: 'Tax identification number' })
  ).toBeChecked()
  expect(
    screen.getByRole('checkbox', { name: 'Invoice email' })
  ).not.toBeChecked()
})

it('disables copying when settings fail to load instead of copying unselected fields', async () => {
  const user = userEvent.setup()
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue()
  const get = vi
    .spyOn(api, 'get')
    .mockRejectedValue(new Error('Settings unavailable'))
  renderInvoice(<InvoiceCopyButton request={pending} />, null)
  const button = screen.getByRole('button', { name: 'Copy invoice details' })
  expect(button).toBeDisabled()
  await waitFor(() => expect(get).toHaveBeenCalled())
  await user.click(button)
  expect(writeText).not.toHaveBeenCalled()
  expect(button).toBeDisabled()
})

it('does not overwrite the clipboard when all selected invoice fields are empty', async () => {
  const user = userEvent.setup()
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        minimum_amount: 1000,
        application_days: 90,
        copy_fields: ['bank_name'],
      },
    },
  })
  renderInvoice(<InvoiceCopyButton request={pending} />, null)
  await waitFor(() =>
    expect(clients[0].getQueryData(['invoices', 'settings'])).toBeDefined()
  )
  const button = screen.getByRole('button', { name: 'Copy invoice details' })
  expect(button).toBeDisabled()
  await user.click(button)
  expect(writeText).not.toHaveBeenCalled()
})

it('clears upload progress after failure and starts a fresh progress state when retrying the same file', async () => {
  const user = userEvent.setup()
  let rejectUpload: (error: Error) => void = () => {}
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((_, reject) => {
        rejectUpload = reject
      })
  )
  vi.spyOn(toast, 'error').mockReturnValue(1)
  const uploading = vi.fn()
  const uploaded = vi.fn()
  renderInvoice(
    <InvoiceFileUpload
      requestId={4}
      title='Example Company'
      uploaded={false}
      onUploadingChange={uploading}
      onUploaded={uploaded}
    />
  )
  const file = new File(['invoice'], 'retry.pdf', { type: 'application/pdf' })
  await user.upload(screen.getByLabelText('Invoice file'), file)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  act(() =>
    post.mock.calls[0][2]?.onUploadProgress?.({
      loaded: 50,
      total: 100,
    } as AxiosProgressEvent)
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
  await act(async () => rejectUpload(new Error('Upload failed')))
  await waitFor(() =>
    expect(screen.getByLabelText('Invoice file')).toBeEnabled()
  )
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(uploaded).not.toHaveBeenCalled()
  expect(uploading).toHaveBeenLastCalledWith(false)
  await user.upload(screen.getByLabelText('Invoice file'), file)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(uploading).toHaveBeenLastCalledWith(true)
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  act(() =>
    post.mock.calls[1][2]?.onUploadProgress?.({
      loaded: 50,
    } as AxiosProgressEvent)
  )
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow')
  expect(screen.getByText('Uploading...')).toBeVisible()
  await act(async () => rejectUpload(new Error('Upload failed')))
})
