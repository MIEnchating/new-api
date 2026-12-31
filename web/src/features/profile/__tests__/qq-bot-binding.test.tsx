import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import { api as http } from '@/lib/http-client'

import { QQBotBindingCard } from '../components/qq-bot-binding-card'

const { get, post, remove, requestVerification } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  remove: vi.fn(),
  requestVerification: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ api: { get, post, delete: remove } }))
vi.mock('@/stores/auth-store', () => {
  const state = { auth: { user: { id: 7 } } }
  return {
    useAuthStore: Object.assign(
      (select: (value: typeof state) => unknown) => select(state),
      { getState: () => state }
    ),
  }
})
vi.mock('@/features/auth/secure-verification', () => ({
  SecureVerificationDialog: () => null,
  useSecureVerification: () => ({
    requestVerification,
    dialogProps: { state: { phase: 'idle' } },
  }),
}))

beforeEach(() => {
  vi.clearAllMocks()
})

it('shows the binding card after StrictMode cancels the first status request', async () => {
  get.mockImplementation((url, options) =>
    http.get(url, {
      ...options,
      adapter: async (config) => ({
        config,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { success: true, data: { group_enabled: true, links: [] } },
      }),
    })
  )
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(
    <StrictMode>
      <QueryClientProvider client={cache}>
        <QQBotBindingCard />
      </QueryClientProvider>
    </StrictMode>
  )
  try {
    expect(
      await screen.findByRole('button', { name: 'Generate group command' })
    ).toBeVisible()
  } finally {
    view.unmount()
    cache.clear()
    get.mockReset()
  }
})

it('only unbinds the verified group even when new bindings are disabled', async () => {
  const first = { id: '31', group: 'AA11BB22CC33' }
  const second = { id: '32', group: 'EE11FF22DD33' }
  get.mockResolvedValue({
    data: {
      success: true,
      data: { group_enabled: false, links: [first, second] },
    },
  })
  remove.mockResolvedValue({
    data: { success: true, data: { group_enabled: false, links: [first] } },
  })
  requestVerification
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ proof_token: 'unbind-proof' })
  const cache = new QueryClient()
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={cache}>
      <QQBotBindingCard />
    </QueryClientProvider>
  )
  try {
    const buttons = await screen.findAllByRole('button', { name: 'Unbind' })
    expect(buttons).toHaveLength(2)
    expect(screen.queryByLabelText('QQ binding code')).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Generate group command' })
    ).toBeNull()
    await user.click(buttons[0])
    expect(remove).not.toHaveBeenCalled()
    await user.click(buttons[1])
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Unbind' })).toHaveLength(1)
    )
    expect(requestVerification).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: 'qq_bot.account.unbind',
        context: { binding_id: '32' },
      })
    )
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('/api/user/qqbot', {
      headers: { 'X-Security-Proof': 'unbind-proof' },
      data: { binding_id: '32' },
    })
    expect(screen.getByText(/AA11BB22CC33/)).toBeVisible()
    expect(screen.queryByText(/EE11FF22DD33/)).toBeNull()
  } finally {
    view.unmount()
    cache.clear()
  }
})

it('copies the group command and binds only after verifying the returned code', async () => {
  const command = `绑定 群聊:${'a'.repeat(42)}A`
  const code = `${'b'.repeat(42)}A`
  get.mockResolvedValue({
    data: {
      success: true,
      data: { enabled: true, bound: false, group_enabled: true },
    },
  })
  post
    .mockResolvedValueOnce({ data: { success: true, data: { command } } })
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          group_enabled: true,
          links: [{ id: '33', group: 'CC22DD11EE33' }],
        },
      },
    })
  requestVerification
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ proof_token: 'group-proof' })
  const cache = new QueryClient()
  const user = userEvent.setup()
  const view = render(
    <QueryClientProvider client={cache}>
      <QQBotBindingCard />
    </QueryClientProvider>
  )
  try {
    await user.click(
      await screen.findByRole('button', { name: 'Generate group command' })
    )
    expect(post).toHaveBeenCalledWith('/api/user/qqbot/group-command')
    expect(await screen.findByText(command)).toBeVisible()
    expect(screen.queryByText(/Send “bind” to the QQ bot privately/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
    expect(await navigator.clipboard.readText()).toBe(command)
    expect(requestVerification).not.toHaveBeenCalled()
    expect(post).toHaveBeenCalledTimes(1)
    await user.type(screen.getByLabelText('QQ binding code'), code)
    await user.click(screen.getByRole('button', { name: 'Bind' }))
    expect(post).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Bind' }))
    expect(await screen.findByRole('button', { name: 'Unbind' })).toBeVisible()
    expect(requestVerification).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'account.binding.bind',
        context: { provider: 'qq_bot', code },
      })
    )
    expect(post).toHaveBeenLastCalledWith(
      '/api/user/qqbot',
      { code },
      { headers: { 'X-Security-Proof': 'group-proof' } }
    )
    expect(screen.queryByText(command)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Generate group command' })
    ).toBeVisible()
  } finally {
    view.unmount()
    cache.clear()
  }
})
