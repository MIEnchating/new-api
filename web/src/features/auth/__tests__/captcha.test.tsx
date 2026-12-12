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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { performCheckin } from '@/features/profile/api'
import { api } from '@/lib/api'

import { login, register, sendEmailVerification } from '../api'
import { ForgotPasswordForm } from '../forgot-password/components/forgot-password-form'

vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: {
      aliyun_captcha: { prefix: 'example', scene_id: 'scene', region: 'cn' },
    },
  }),
}))

afterEach(() => {
  vi.restoreAllMocks()
  document.querySelector('#aliyun-captcha-sdk')?.remove()
  delete window.initAliyunCaptcha
  delete window.AliyunCaptchaConfig
})

it('retries a failed SDK load and requires a fresh proof after a rejected reset', async () => {
  const user = userEvent.setup()
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: false, message: 'Verification failed' },
  })
  render(<ForgotPasswordForm />)
  const submit = screen.getByRole('button', { name: 'Send reset email' })
  expect(submit).toBeDisabled()
  const script = document.querySelector('#aliyun-captcha-sdk')
  if (!script) throw new Error('Missing SDK script')
  fireEvent.error(script)
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(window.AliyunCaptchaConfig).toEqual({
    prefix: 'example',
    region: 'cn',
  })
  const proofs: Array<(token: string) => void> = []
  window.initAliyunCaptcha = (options) => {
    expect(options.SceneId).toBe('scene')
    expect(options.mode).toBe('popup')
    proofs.push(options.success)
    document
      .querySelector(options.button)
      ?.addEventListener('click', () => options.success('abc+/=='))
    options.getInstance({})
  }
  const retry = document.querySelector('#aliyun-captcha-sdk')
  if (!retry) throw new Error('Missing SDK retry')
  fireEvent.load(retry)
  await user.type(screen.getByRole('textbox'), 'user@example.com')
  await user.click(
    await screen.findByRole('button', { name: 'Security Check' })
  )
  expect(submit).toBeEnabled()
  const [stale] = proofs
  await user.click(submit)
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/reset_password', {
      params: { email: 'user@example.com' },
      headers: { 'X-Captcha-Token': 'abc+/==' },
      disableDuplicate: true,
      skipAuthRefresh: true,
    })
  )
  await screen.findByRole('button', { name: 'Security Check' })
  act(() => stale('late'))
  expect(submit).toBeDisabled()
})

it('sends one-time proofs only in headers without replay on a session refresh', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue({ data: { success: true } })
  const credentials = { username: 'member', password: 'example' }
  await login({ ...credentials, captchaToken: 'login-proof' })
  await sendEmailVerification('member@example.com', 'mail-proof')
  await register({ ...credentials, captchaToken: 'registration-proof' })
  await performCheckin('checkin-proof')
  expect(get).toHaveBeenCalledWith('/api/verification', {
    params: { email: 'member@example.com' },
    headers: { 'X-Captcha-Token': 'mail-proof' },
    skipAuthRefresh: true,
    disableDuplicate: true,
  })
  expect(post.mock.calls).toEqual([
    [
      '/api/user/login',
      credentials,
      expect.objectContaining({
        headers: { 'X-Captcha-Token': 'login-proof' },
        skipAuthRefresh: true,
      }),
    ],
    [
      '/api/user/register',
      credentials,
      expect.objectContaining({
        headers: { 'X-Captcha-Token': 'registration-proof' },
        skipAuthRefresh: true,
      }),
    ],
    [
      '/api/user/checkin',
      undefined,
      expect.objectContaining({
        headers: { 'X-Captcha-Token': 'checkin-proof' },
        singleUseAuthorization: true,
      }),
    ],
  ])
})
