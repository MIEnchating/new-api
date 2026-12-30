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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance, type i18n } from 'i18next'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import type { UpdateOptionRequest } from '../../types'
import { BotProtectionSection } from '../bot-protection-section'

const defaults = {
  CaptchaProvider: 'turnstile' as const,
  AliyunCaptchaRegion: 'cn' as const,
  AliyunCaptchaPrefix: '',
  AliyunCaptchaSceneId: '',
  AliyunCaptchaCredentialsConfigured: false,
  AliyunCaptchaEncryptionEnabled: false,
  AliyunCaptchaEncryptionTTL: 300,
  AliyunCaptchaEKeyConfigured: false,
  AliyunCaptchaEKey: '',
  AliyunCaptchaAccessKeyId: '',
  AliyunCaptchaAccessKeySecret: '',
  TurnstileCheckEnabled: false,
  TurnstileSiteKey: '',
  TurnstileSecretKey: '',
}

let testI18n: i18n
let refreshSettings: (settings: typeof defaults) => void = () => {}

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [settings, setSettings] = useState(defaults)
  refreshSettings = setSettings
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  )

  return (
    <I18nextProvider i18n={testI18n}>
      <QueryClientProvider client={client}>
        <div ref={setContainer} />
        <SettingsPageProvider actionsContainer={container}>
          <BotProtectionSection defaultValues={settings} />
        </SettingsPageProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}

async function renderSettings() {
  const route = createRootRoute({ component: Fixture })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
}

beforeEach(async () => {
  testI18n = createInstance()
  await testI18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: {} }, zh },
    interpolation: { escapeValue: false },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

describe('Bot Protection settings saves', () => {
  it('keeps edited values while an option update refreshes settings', async () => {
    let resolveFirstUpdate!: (response: {
      data: { success: boolean; message: string }
    }) => void
    vi.mocked(api.put).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstUpdate = resolve
        }) as never
    )
    const user = userEvent.setup()
    await renderSettings()
    await user.type(
      screen.getByRole('textbox', { name: 'Site Key' }),
      'site-key'
    )
    await user.type(screen.getByLabelText('Secret Key'), 'secret-key')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))

    await act(async () => {
      refreshSettings({ ...defaults, TurnstileSiteKey: 'site-key' })
    })
    expect(screen.getByRole('textbox', { name: 'Site Key' })).toHaveValue(
      'site-key'
    )
    expect(screen.getByLabelText('Secret Key')).toHaveValue('secret-key')

    resolveFirstUpdate({ data: { success: true, message: '' } })
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText('Secret Key')).toHaveValue('secret-key')
  })

  it('saves both keys before enabling Turnstile in one save', async () => {
    const savedOptions: Record<string, string | number | boolean> = {}
    const put = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
      const request = body as UpdateOptionRequest
      savedOptions[request.key] = request.value
      return { data: { success: true, message: '' } } as never
    })
    const user = userEvent.setup()
    await renderSettings()
    await user.type(
      screen.getByRole('textbox', { name: 'Site Key' }),
      'site-key'
    )
    await user.type(screen.getByLabelText('Secret Key'), 'secret-key')
    await user.click(screen.getByRole('switch', { name: 'Enable Turnstile' }))
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(put).toHaveBeenCalledTimes(3))
    expect(
      put.mock.calls.map(([, body]) => (body as UpdateOptionRequest).key)
    ).toEqual([
      'TurnstileSiteKey',
      'TurnstileSecretKey',
      'TurnstileCheckEnabled',
    ])
    expect(savedOptions).toEqual({
      TurnstileSiteKey: 'site-key',
      TurnstileSecretKey: 'secret-key',
      TurnstileCheckEnabled: true,
    })
  })
})

it('translates the Alibaba Cloud setup instructions and fields when switching to Chinese', async () => {
  const user = userEvent.setup()
  await renderSettings()
  await user.click(screen.getByRole('combobox', { name: 'Provider' }))
  await user.click(
    await screen.findByRole('option', { name: 'Alibaba Cloud CAPTCHA 2.0' })
  )
  expect(screen.getByText(/Use a live Web\/H5 scene/)).toBeVisible()

  await act(async () => {
    await testI18n.changeLanguage('zh')
  })
  expect(screen.getByText(/data\/aliyun-captcha\.key/)).toHaveTextContent(
    /场景.*加密.*备份/
  )
  expect(screen.getByLabelText('验证码身份标识前缀')).toBeVisible()
  expect(screen.getByLabelText('场景标识')).toBeVisible()
  expect(screen.getByLabelText('访问密钥标识')).toHaveAttribute(
    'placeholder',
    '请输入访问密钥标识'
  )
  expect(screen.getByLabelText('访问密钥值')).toHaveAttribute(
    'placeholder',
    '请输入访问密钥值'
  )
})

it('requires a Web scene before enabling Alibaba Cloud and defaults to Shanghai', async () => {
  const user = userEvent.setup()
  await renderSettings()
  const provider = screen.getByRole('combobox', { name: 'Provider' })
  expect(provider).toHaveTextContent('Cloudflare Turnstile')
  await user.click(provider)
  expect(provider).toHaveAttribute('aria-expanded', 'true')
  await user.click(
    await screen.findByRole('option', { name: 'Alibaba Cloud CAPTCHA 2.0' })
  )
  expect(provider).toHaveTextContent('Alibaba Cloud CAPTCHA 2.0')
  const region = screen.getByRole('combobox', { name: 'Deployment Region' })
  expect(region).toHaveTextContent('China (Shanghai)')
  await user.click(region)
  await screen.findByRole('option', { name: 'Singapore' })
  await user.keyboard('{End}{Enter}')
  expect(region).toHaveTextContent('Singapore')
  expect(region).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByLabelText('Secret Key')).toBeNull()
  await user.type(screen.getByLabelText('CAPTCHA identity prefix'), 'example')
  await user.type(screen.getByLabelText('Scene ID'), 'scene')
  await user.click(
    screen.getByRole('switch', { name: 'Enable Alibaba Cloud CAPTCHA' })
  )
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(
    await screen.findByText('Enter both the AccessKey ID and AccessKey Secret.')
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()
  await user.type(screen.getByLabelText('AccessKey ID'), 'ram-test-id')
  await user.type(screen.getByLabelText('AccessKey Secret'), 'ram-test-secret')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(6))
  expect(vi.mocked(api.put).mock.calls.map(([, body]) => body)).toEqual([
    { key: 'AliyunCaptchaRegion', value: 'sgp' },
    { key: 'AliyunCaptchaPrefix', value: 'example' },
    { key: 'AliyunCaptchaSceneId', value: 'scene' },
    {
      key: 'AliyunCaptchaCredentialsSecret',
      value: JSON.stringify({
        access_key_id: 'ram-test-id',
        access_key_secret: 'ram-test-secret',
      }),
    },
    { key: 'CaptchaProvider', value: 'aliyun' },
    { key: 'TurnstileCheckEnabled', value: true },
  ])
})

it('stops before switching providers if saving the scene fails', async () => {
  const user = userEvent.setup()
  await renderSettings()
  await user.click(screen.getByRole('combobox', { name: 'Provider' }))
  await user.click(
    await screen.findByRole('option', { name: 'Alibaba Cloud CAPTCHA 2.0' })
  )
  await user.type(screen.getByLabelText('CAPTCHA identity prefix'), 'example')
  await user.type(screen.getByLabelText('Scene ID'), 'scene')
  await user.type(screen.getByLabelText('AccessKey ID'), 'ram-test-id')
  await user.type(screen.getByLabelText('AccessKey Secret'), 'ram-test-secret')
  await user.click(
    screen.getByRole('switch', { name: 'Enable Alibaba Cloud CAPTCHA' })
  )
  vi.mocked(api.put)
    .mockResolvedValueOnce({ data: { success: true } })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Invalid parameters' },
    })
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled()
  )
  expect(vi.mocked(api.put).mock.calls.map(([, body]) => body)).toEqual([
    { key: 'AliyunCaptchaPrefix', value: 'example' },
    { key: 'AliyunCaptchaSceneId', value: 'scene' },
  ])
})

it('requires both credentials and preserves the active provider on failed credential updates', async () => {
  const user = userEvent.setup()
  await renderSettings()
  await user.click(screen.getByRole('combobox', { name: 'Provider' }))
  await user.click(
    await screen.findByRole('option', { name: 'Alibaba Cloud CAPTCHA 2.0' })
  )
  await user.type(screen.getByLabelText('CAPTCHA identity prefix'), 'example')
  await user.type(screen.getByLabelText('Scene ID'), 'scene')
  await user.click(
    screen.getByRole('switch', { name: 'Enable Alibaba Cloud CAPTCHA' })
  )
  await user.type(screen.getByLabelText('AccessKey ID'), 'ram-test-id')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(
    await screen.findByText('Enter both the AccessKey ID and AccessKey Secret.')
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()

  await user.type(screen.getByLabelText('AccessKey Secret'), 'ram-test-secret')
  vi.mocked(api.put)
    .mockResolvedValueOnce({
      data: { success: true },
    })
    .mockResolvedValueOnce({
      data: { success: true },
    })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Unable to save credentials' },
    })
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(3))
  expect(
    vi
      .mocked(api.put)
      .mock.calls.map(([, body]) => (body as UpdateOptionRequest).key)
  ).toEqual([
    'AliyunCaptchaPrefix',
    'AliyunCaptchaSceneId',
    'AliyunCaptchaCredentialsSecret',
  ])
  expect(vi.mocked(api.put).mock.calls[2]?.[1]).toEqual({
    key: 'AliyunCaptchaCredentialsSecret',
    value: JSON.stringify({
      access_key_id: 'ram-test-id',
      access_key_secret: 'ram-test-secret',
    }),
  })
})

it('requires an ekey before enabling scene encryption and keeps the saved key on lifetime edits', async () => {
  const user = userEvent.setup()
  await renderSettings()
  await user.click(screen.getByRole('combobox', { name: 'Provider' }))
  await user.click(
    await screen.findByRole('option', { name: 'Alibaba Cloud CAPTCHA 2.0' })
  )
  await user.click(screen.getByRole('switch', { name: 'Encrypt scene ID' }))
  const save = screen.getByRole('button', { name: 'Save Changes' })
  await user.click(save)
  expect(
    await screen.findByText(
      'Enter a valid Alibaba Cloud CAPTCHA encryption key (ekey).'
    )
  ).toBeVisible()
  expect(api.put).not.toHaveBeenCalled()
  const key = screen.getByLabelText('Scene encryption key (ekey)')
  const ekey = btoa('x'.repeat(32))
  await user.click(key)
  await user.paste(ekey)
  await user.click(save)
  await waitFor(() => expect(key).toHaveValue(''))
  const saved = vi.mocked(api.put)
  expect(saved.mock.calls[0][1]).toEqual({
    key: 'AliyunCaptchaEncryptionSecret',
    value: JSON.stringify({ enabled: true, expire_time: 300, ekey }),
  })
  const ttl = screen.getByRole('spinbutton', {
    name: 'Encrypted scene ID lifetime (seconds)',
  })
  fireEvent.change(ttl, { target: { value: '0' } })
  await user.click(save)
  expect(ttl).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(ttl, { target: { value: '600' } })
  await user.click(save)
  await waitFor(() =>
    expect(saved).toHaveBeenCalledWith('/api/option/', {
      key: 'AliyunCaptchaEncryptionSecret',
      value: JSON.stringify({ enabled: true, expire_time: 600 }),
    })
  )
})
