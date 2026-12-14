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
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { AliyunCaptchaButton } from '@/components/aliyun-captcha'
import { Turnstile } from '@/components/turnstile'
import { useStatus } from '@/hooks/use-status'

export function useCaptcha() {
  const { status } = useStatus()
  const { t } = useTranslation()
  const aliyun = status?.aliyun_captcha
  const siteKey = status?.turnstile_check
    ? status.turnstile_site_key
    : undefined
  const [token, setToken] = useState('')
  const [generation, setGeneration] = useState(0)
  const reset = useCallback(() => {
    setToken('')
    setGeneration((previous) => previous + 1)
  }, [])

  const hasAliyunToken = Boolean(aliyun && token)
  useEffect(() => {
    if (!hasAliyunToken) return
    // Alibaba Cloud V3 proofs expire after 90 seconds.
    const timer = window.setTimeout(reset, 85000)
    return () => window.clearTimeout(timer)
  }, [hasAliyunToken, reset])

  let widget = null
  if (aliyun) {
    widget = token ? (
      <span role='status' className='text-success text-sm'>
        {t('Verification complete')}
      </span>
    ) : (
      <AliyunCaptchaButton config={aliyun} onVerify={setToken} />
    )
  } else if (status?.turnstile_check) {
    widget = (
      <Turnstile
        key={generation}
        siteKey={siteKey ?? ''}
        onVerify={setToken}
        onExpire={reset}
      />
    )
  }
  const ready = !widget || Boolean(token)
  function takeToken(): string | null {
    if (!ready) {
      toast.info(t('Please complete the security check to continue.'))
      return null
    }
    if (token) reset()
    return token
  }

  return { ready, takeToken, widget }
}
