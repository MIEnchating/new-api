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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ModelSquareOrderDialog } from '../components/dialogs/model-square-order-dialog'

const clients: QueryClient[] = []

function mockApi(
  saved: Record<string, string> | Promise<Record<string, string>>,
  usage: Record<string, { requests: number; tokens: number }> | Error = {}
) {
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/option/') {
      const data = Object.entries(await saved).map(([key, value]) => ({
        key,
        value,
      }))
      return { data: { success: true, data } }
    }
    if (url === '/api/models/square_usage') {
      const totals = Object.hasOwn(config?.params ?? {}, 'include_usage')
        ? {}
        : usage
      if (totals instanceof Error) throw totals
      // Every square model, including ones only other groups can see
      const data = ['alpha', 'beta', 'gamma'].map((name) => ({
        model_name: name,
        vendor_name: 'Acme',
        requests: totals[name]?.requests ?? 0,
        tokens: totals[name]?.tokens ?? 0,
      }))
      return { data: { success: true, data } }
    }
    return { data: { success: true, data: {} } }
  })
  return vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } })
}

function renderDialog(onOpenChange = vi.fn(), initiallyOpen = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  clients.push(client)
  const view = render(
    <QueryClientProvider client={client}>
      <ModelSquareOrderDialog
        open={initiallyOpen}
        onOpenChange={onOpenChange}
      />
    </QueryClientProvider>
  )
  return {
    rerender: (open: boolean) =>
      view.rerender(
        <QueryClientProvider client={client}>
          <ModelSquareOrderDialog open={open} onOpenChange={onOpenChange} />
        </QueryClientProvider>
      ),
  }
}

afterEach(() => {
  for (const client of clients) client.clear()
  clients.length = 0
  vi.restoreAllMocks()
})

describe('model square order dialog', () => {
  it('loads the saved order on open before allowing edits', async () => {
    let resolveOptions!: (value: Record<string, string>) => void
    const saved = new Promise<Record<string, string>>((resolve) => {
      resolveOptions = resolve
    })
    mockApi(saved)
    const dialog = renderDialog(vi.fn(), false)

    expect(api.get).not.toHaveBeenCalled()
    dialog.rerender(true)

    const usageMode = screen.getByRole('button', { name: 'Most used' })
    expect(usageMode).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(api.get).toHaveBeenCalledWith('/api/option/')

    resolveOptions({
      'model_square_setting.sort_mode': 'manual',
      'model_square_setting.sort_models': '["beta"]',
    })
    expect(
      await screen.findByRole('button', { name: 'Remove beta' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Manual order', pressed: true })
    ).toBeEnabled()
    expect(usageMode).toBeEnabled()
  })

  it('shows each valid name once when the saved order contains invalid or duplicate entries', async () => {
    mockApi({
      'model_square_setting.sort_mode': 'manual',
      'model_square_setting.sort_models': '["beta",null,"alpha","beta",""]',
    })
    renderDialog()

    await screen.findByRole('button', { name: 'Remove alpha' })
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Remove beta' })).toHaveLength(
      1
    )
  })

  it('keeps list edits as a draft and saves only the changed setting', async () => {
    const post = mockApi({
      'model_square_setting.sort_mode': 'manual',
      'model_square_setting.sort_models': '["beta","alpha"]',
    })
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    renderDialog(onOpenChange)

    await user.click(
      await screen.findByRole('button', { name: 'Move alpha up' })
    )
    await user.click(screen.getByRole('button', { name: 'Remove beta' }))
    await user.click(screen.getByRole('combobox', { name: 'Add model' }))
    await user.click(await screen.findByRole('option', { name: /gamma/ }))
    expect(screen.getByRole('button', { name: 'Remove gamma' })).toBeVisible()
    expect(post).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/api/option/bulk', {
      options: [
        {
          key: 'model_square_setting.sort_models',
          value: '["alpha","gamma"]',
        },
      ],
    })
  })

  it('disables saving after the administrator restores the saved order', async () => {
    const post = mockApi({ 'model_square_setting.sort_mode': 'manual' })
    const user = userEvent.setup()
    renderDialog()

    const manual = await screen.findByRole('button', {
      name: 'Manual order',
      pressed: true,
    })
    await user.click(screen.getByRole('button', { name: 'Most used' }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    await user.click(manual)

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(post).not.toHaveBeenCalled()
  })

  it('saves several changed settings together and shows one success toast', async () => {
    const post = mockApi({ 'model_square_setting.sort_mode': 'manual' })
    const success = vi.spyOn(toast, 'success')
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    renderDialog(onOpenChange)

    await user.click(await screen.findByRole('button', { name: 'Most used' }))
    await user.click(screen.getByRole('button', { name: 'Requests' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/option/bulk', {
      options: [
        { key: 'model_square_setting.sort_mode', value: 'usage' },
        { key: 'model_square_setting.sort_metric', value: 'requests' },
      ],
    })
    expect(success).toHaveBeenCalledTimes(1)
    expect(success).toHaveBeenCalledWith('Setting updated successfully')
  })

  it('keeps the dialog and the draft open when saving fails', async () => {
    const post = mockApi({ 'model_square_setting.sort_mode': 'manual' })
    post.mockResolvedValue({
      data: { success: false, message: 'Invalid model square order setting' },
    })
    const success = vi.spyOn(toast, 'success')
    const error = vi.spyOn(toast, 'error')
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    renderDialog(onOpenChange)

    const usageMode = screen.getByRole('button', { name: 'Most used' })
    await waitFor(() => expect(usageMode).toBeEnabled())
    await user.click(usageMode)
    await user.click(screen.getByRole('button', { name: 'Requests' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/option/bulk', {
      options: [
        { key: 'model_square_setting.sort_mode', value: 'usage' },
        { key: 'model_square_setting.sort_metric', value: 'requests' },
      ],
    })
    expect(error).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith('Invalid model square order setting')
    expect(success).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Requests' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('discards the draft when the dialog is cancelled', async () => {
    const post = mockApi({ 'model_square_setting.sort_mode': 'manual' })
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    const dialog = renderDialog(onOpenChange)

    await user.click(await screen.findByRole('button', { name: 'Most used' }))
    expect(screen.getByRole('button', { name: 'Most used' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    dialog.rerender(false)
    dialog.rerender(true)

    expect(
      await screen.findByRole('button', { name: 'Manual order' })
    ).toHaveAttribute('aria-pressed', 'true')
    expect(post).not.toHaveBeenCalled()
  })

  it('ranks the other models by the chosen metric after the pinned ones', async () => {
    mockApi(
      {
        'model_square_setting.sort_mode': 'mixed',
        'model_square_setting.sort_metric': 'tokens',
        'model_square_setting.sort_models': '["beta"]',
      },
      {
        gamma: { requests: 3, tokens: 9000 },
        alpha: { requests: 8, tokens: 100 },
      }
    )
    const user = userEvent.setup()
    renderDialog()

    const others = await screen.findByRole('list', { name: 'Other models' })
    const rows = () => within(others).getAllByRole('listitem')
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toHaveTextContent(/^2.*gamma.*9K$/)
    expect(rows()[1]).toHaveTextContent(/^3.*alpha.*100$/)

    await user.click(screen.getByRole('button', { name: 'Requests' }))

    expect(rows()[0]).toHaveTextContent(/^2.*alpha.*8$/)
    expect(rows()[1]).toHaveTextContent(/^3.*gamma.*3$/)
  })

  it('says the order falls back to names when there is no usage', async () => {
    mockApi({ 'model_square_setting.sort_mode': 'usage' })
    renderDialog()

    expect(
      await screen.findByText('No usage data, so models are ordered by name.')
    ).toBeVisible()
  })

  it('keeps the manual picker usable when loading usage fails', async () => {
    mockApi(
      { 'model_square_setting.sort_mode': 'mixed' },
      new Error('context deadline exceeded')
    )
    const user = userEvent.setup()
    renderDialog()

    expect(await screen.findByText('Failed to fetch usage')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Manual order' }))
    await user.click(screen.getByRole('combobox', { name: 'Add model' }))
    await user.click(await screen.findByRole('option', { name: /gamma/ }))
    expect(screen.getByRole('button', { name: 'Remove gamma' })).toBeVisible()
  })
})
