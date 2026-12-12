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
import i18n from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Wallet } from '..'
import { RedemptionSuccessDialog } from '../components/dialogs/redemption-success-dialog'

const clients: QueryClient[] = []
const previousConfig = useSystemConfigStore.getState().config

beforeEach(async () => {
  localStorage.clear()
  await i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
  useSystemConfigStore.getState().setConfig({
    currency: {
      displayInCurrency: true,
      quotaDisplayType: 'USD',
      quotaPerUnit: 500000,
      usdExchangeRate: 7,
      customCurrencySymbol: '¤',
      customCurrencyExchangeRate: 1,
    },
  })
})

afterEach(() => {
  for (const client of clients) client.clear()
  clients.length = 0
  useSystemConfigStore.getState().setConfig(previousConfig)
  toast.dismiss()
  localStorage.clear()
})

function renderWallet(options: { refreshFails?: boolean } = {}) {
  let userFetches = 0
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/self') {
      userFetches++
      if (options.refreshFails && userFetches > 1) {
        throw new Error('Balance refresh unavailable')
      }
      return {
        data: {
          success: true,
          data: { id: 1, quota: 500000, used_quota: 0, request_count: 0 },
        },
      }
    }
    if (url === '/api/user/topup/info') {
      return {
        data: {
          success: true,
          data: {
            enable_redemption: true,
            enable_online_topup: false,
            amount_options: [],
            pay_methods: [],
          },
        },
      }
    }
    if (url === '/api/subscription/plans') {
      return { data: { success: true, data: [] } }
    }
    return { data: { success: true, data: {} } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <Wallet />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

test('shows the credited amount only after success and closes on Collect without another redemption', async () => {
  let finish!: (value: { data: { success: boolean; data: number } }) => void
  const response = new Promise<{ data: { success: boolean; data: number } }>(
    (resolve) => {
      finish = resolve
    }
  )
  const redeem = vi.spyOn(api, 'post').mockImplementation(async (url) => {
    if (url === '/api/user/topup') return response
    return { data: { success: true, data: '1' } }
  })
  renderWallet()
  const user = userEvent.setup()
  const input = await screen.findByRole('textbox', { name: 'Have a Code?' })
  await user.type(input, 'packet-code')
  await user.click(screen.getByRole('button', { name: 'Redeem' }))
  expect(screen.getByRole('button', { name: 'Redeem' })).toBeDisabled()
  expect(input).toHaveAttribute('readonly')
  expect(screen.getByRole('form', { name: 'Have a Code?' })).toHaveAttribute(
    'aria-busy',
    'true'
  )
  expect(
    screen.queryByRole('dialog', { name: 'Redemption successful' })
  ).not.toBeInTheDocument()

  await act(async () => {
    finish({ data: { success: true, data: 2500000 } })
  })
  const dialog = await screen.findByRole('dialog', {
    name: 'Redemption successful',
  })
  expect(within(dialog).getByText('$5')).toBeVisible()
  expect(
    within(dialog).getByText('Your reward has been added to your wallet.')
  ).toBeVisible()
  await waitFor(() => expect(input).toHaveValue(''))
  const collect = within(dialog).getByRole('button', { name: 'Collect reward' })
  await waitFor(() => expect(collect).toHaveFocus())
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Redemption successful' })
    ).not.toBeInTheDocument()
  )
  expect(
    redeem.mock.calls.filter(([url]) => url === '/api/user/topup')
  ).toHaveLength(1)
})

test.each(['business', 'network'])(
  'does not show a reward card when redemption fails: %s',
  async (failure) => {
    const errorToast = vi.spyOn(toast, 'error')
    vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url !== '/api/user/topup') {
        return { data: { success: true, data: '1' } }
      }
      if (failure === 'network') throw new Error('Redemption unavailable')
      return { data: { success: false, message: 'Invalid code' } }
    })
    renderWallet()
    const user = userEvent.setup()
    const input = await screen.findByRole('textbox', { name: 'Have a Code?' })
    await user.type(input, 'invalid-code')
    await user.click(screen.getByRole('button', { name: 'Redeem' }))
    await waitFor(() => expect(errorToast).toHaveBeenCalled())
    expect(
      screen.queryByRole('dialog', { name: 'Redemption successful' })
    ).not.toBeInTheDocument()
    expect(input).toHaveValue('invalid-code')
    expect(screen.getByRole('button', { name: 'Redeem' })).toBeEnabled()
  }
)

test('keeps the successful reward visible when the balance refresh fails', async () => {
  const errorToast = vi.spyOn(toast, 'error')
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: 1000000 },
  })
  renderWallet({ refreshFails: true })
  const user = userEvent.setup()
  const input = await screen.findByRole('textbox', { name: 'Have a Code?' })
  await user.type(input, 'credited-code')
  await user.click(screen.getByRole('button', { name: 'Redeem' }))
  const dialog = await screen.findByRole('dialog', {
    name: 'Redemption successful',
  })
  await waitFor(() =>
    expect(errorToast).toHaveBeenCalledWith('Balance refresh unavailable')
  )
  expect(within(dialog).getByText('$2')).toBeVisible()
  expect(input).toHaveValue('')
  await user.click(
    within(dialog).getByRole('button', { name: 'Collect reward' })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
})

test.each([
  { type: 'USD', expected: '$5' },
  { type: 'CNY', expected: '¥35' },
  { type: 'TOKENS', expected: '2500000' },
] as const)(
  'displays the credited quota using the configured $type unit',
  ({ type, expected }) => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...useSystemConfigStore.getState().config.currency,
        quotaDisplayType: type,
      },
    })
    render(
      <I18nextProvider i18n={i18n}>
        <RedemptionSuccessDialog quota={2500000} onClose={vi.fn()} />
      </I18nextProvider>
    )
    expect(
      within(screen.getByRole('dialog')).getByText(expected, { exact: false })
    ).toBeVisible()
  }
)

test('updates the reward card language and supports Escape to close', async () => {
  const onClose = vi.fn()
  render(
    <I18nextProvider i18n={i18n}>
      <RedemptionSuccessDialog quota={2500000} onClose={onClose} />
    </I18nextProvider>
  )
  await act(async () => {
    await i18n.changeLanguage('zh')
  })
  const dialog = screen.getByRole('dialog', { name: '兑换成功' })
  expect(within(dialog).getByText('本次到账')).toBeVisible()
  expect(within(dialog).getByRole('button', { name: '收下' })).toBeVisible()
  await userEvent.setup().keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledOnce()
})

test('rejects whitespace and submits a pasted code with Enter, ready for another redemption after closing', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: 500000 },
  })
  renderWallet()
  const user = userEvent.setup()
  const input = await screen.findByRole('textbox', { name: 'Have a Code?' })
  const redeem = screen.getByRole('button', { name: 'Redeem' })
  await user.type(input, '   {Enter}')
  expect(redeem).toBeDisabled()
  const code = 'long-voucher-'.repeat(8)
  await user.paste(`${code} `)
  await user.keyboard('{Enter}')
  const first = await screen.findByRole('dialog')
  expect(post).toHaveBeenCalledWith('/api/user/topup', { key: code })
  await user.click(
    within(first).getByRole('button', { name: 'Collect reward' })
  )
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(redeem).toBeDisabled()
  await user.type(input, 'another-code{Enter}')
  expect(
    within(await screen.findByRole('dialog')).getByText('$1')
  ).toBeVisible()
  expect(
    post.mock.calls.filter(([url]) => url === '/api/user/topup')
  ).toHaveLength(2)
})

test('keeps a long amount readable in the reward card and offers an immediate action with reduced motion', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <RedemptionSuccessDialog quota={500000000000000} onClose={vi.fn()} />
    </I18nextProvider>
  )
  const card = screen.getByRole('dialog')
  expect(card).toHaveClass('motion-reduce:transition-none')
  expect(within(card).getByText(/^\$1[\d,]+/)).toHaveClass('wrap-anywhere')
  expect(
    within(card).getByRole('button', { name: 'Collect reward' })
  ).toBeEnabled()
})
