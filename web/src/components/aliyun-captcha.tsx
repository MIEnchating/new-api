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
import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import type { AliyunCaptchaConfig } from '@/features/auth/types'
import { api } from '@/lib/api'

type CaptchaInstance = { hide?: () => void }

declare global {
  interface Window {
    AliyunCaptchaConfig?: Pick<AliyunCaptchaConfig, 'region' | 'prefix'>
    initAliyunCaptcha?: (options: {
      SceneId: string
      EncryptedSceneId?: string
      mode: 'popup'
      element: string
      button: string
      language: string
      success: (token: string) => void
      fail?: () => void
      onError: () => void
      getInstance: (instance: CaptchaInstance) => void
    }) => void
  }
}

let sdk: Promise<void> | undefined

function loadCaptcha(
  region: AliyunCaptchaConfig['region'],
  prefix: string
): Promise<void> {
  if (
    sdk &&
    window.AliyunCaptchaConfig?.region === region &&
    window.AliyunCaptchaConfig.prefix === prefix
  ) {
    return sdk
  }

  // The provider reads these settings when the script executes.
  window.AliyunCaptchaConfig = { region, prefix }
  document.querySelector('#aliyun-captcha-sdk')?.remove()
  const script = document.createElement('script')
  script.id = 'aliyun-captcha-sdk'
  script.src =
    'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js'
  sdk = new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Timeout')), 12000)
    script.addEventListener(
      'load',
      () => {
        window.clearTimeout(timeout)
        if (window.initAliyunCaptcha) resolve()
        else reject(new Error('Missing CAPTCHA SDK'))
      },
      { once: true }
    )
    script.addEventListener(
      'error',
      () => {
        window.clearTimeout(timeout)
        reject(new Error('CAPTCHA unavailable'))
      },
      { once: true }
    )
    document.head.appendChild(script)
  }).catch((error) => {
    if (script.isConnected) {
      script.remove()
      sdk = undefined
    }
    throw error
  })
  return sdk
}

interface CaptchaProps {
  config: AliyunCaptchaConfig
  onVerify: (token: string) => void
  disabled?: boolean
  label?: string
}

export function AliyunCaptchaButton(props: CaptchaProps) {
  const { t, i18n } = useTranslation()
  const id = `aliyun-${useId().replaceAll(/[^a-z0-9_-]/gi, '')}`
  const { region, prefix, scene_id, encrypted } = props.config
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const verified = useEffectEvent(props.onVerify)
  const language = i18n.language.startsWith('zh') ? 'cn' : 'en'

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    let instance: CaptchaInstance | undefined
    const fail = () => {
      if (!active) return
      active = false
      window.clearTimeout(timer)
      controller.abort()
      instance?.hide?.()
      setState('failed')
    }
    const timer = window.setTimeout(fail, 20000)
    setState('loading')
    loadCaptcha(region, prefix)
      .then(async () => {
        if (!active) return
        let encryptedSceneId: string | undefined
        if (encrypted) {
          const { data } = await api.get<{
            success: boolean
            data?: { encrypted_scene_id: string }
          }>('/api/captcha/aliyun/scene', {
            signal: controller.signal,
            disableDuplicate: true,
            skipAuthRefresh: true,
            skipBusinessError: true,
            skipErrorHandler: true,
          })
          if (!active) return
          encryptedSceneId = data.data?.encrypted_scene_id
          if (
            !data.success ||
            typeof encryptedSceneId !== 'string' ||
            !encryptedSceneId.trim()
          ) {
            return fail()
          }
        }
        window.initAliyunCaptcha?.({
          SceneId: scene_id,
          ...(encryptedSceneId && { EncryptedSceneId: encryptedSceneId }),
          mode: 'popup',
          element: `#${id}`,
          button: `#${id}-button`,
          language,
          getInstance(value) {
            if (!active) return
            window.clearTimeout(timer)
            instance = value
            setState('ready')
          },
          success(token) {
            if (!active || !token) return
            active = false
            verified(token)
          },
          // The SDK can follow a failed invisible check with a slider.
          // Leave challenge retries to it and only abort on SDK errors.
          onError: fail,
        })
      })
      .catch(fail)
    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
      if (instance) instance.hide?.()
    }
  }, [attempt, encrypted, id, language, prefix, region, scene_id])

  if (state === 'failed') {
    return (
      <div role='alert'>
        {t('Verification failed. Please try again.')}
        <Button
          type='button'
          variant='link'
          onClick={() => {
            setState('loading')
            setAttempt((value) => value + 1)
          }}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  }

  return (
    <>
      <div id={id} />
      {/* The SDK owns onclick. React updates the Button's handler when it
          becomes enabled, so let clicks bubble to a separate SDK target. */}
      <div key={attempt} id={`${id}-button`} className='contents'>
        <Button
          type='button'
          variant={props.label ? 'default' : 'outline'}
          disabled={props.disabled || state !== 'ready'}
        >
          {state === 'loading'
            ? t('Loading...')
            : props.label || t('Security Check')}
        </Button>
      </div>
    </>
  )
}
