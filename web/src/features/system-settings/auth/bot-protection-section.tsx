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
import { useEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { PasswordInput } from '@/components/password-input'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

// The console issues a standard Base64 string encoding a 32-byte AES key.
const sceneKeySchema = z
  .base64()
  .length(44)
  .regex(/[^=]=$/)

const botProtectionSchema = z.object({
  AliyunCaptchaRegion: z.enum(['cn', 'sgp']),
  AliyunCaptchaPrefix: z.string().trim(),
  AliyunCaptchaSceneId: z.string().trim(),
  AliyunCaptchaAccessKeyId: z.string(),
  AliyunCaptchaAccessKeySecret: z.string(),
  AliyunCaptchaEncryptionEnabled: z.boolean(),
  AliyunCaptchaEncryptionTTL: z.number(),
  AliyunCaptchaEKeyConfigured: z.boolean(),
  AliyunCaptchaEKey: z.string(),
  AliyunCaptchaCredentialsConfigured: z.boolean(),
  TurnstileSiteKey: z.string().optional(),
  TurnstileSecretKey: z.string().optional(),
  CaptchaProvider: z.enum(['turnstile', 'aliyun']),
  TurnstileCheckEnabled: z.boolean(),
})

type BotProtectionFormValues = z.infer<typeof botProtectionSchema>

type BotProtectionSectionProps = {
  defaultValues: BotProtectionFormValues
}

export function BotProtectionSection({
  defaultValues,
}: BotProtectionSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const form = useForm<BotProtectionFormValues>({
    resolver: zodResolver(botProtectionSchema),
    defaultValues,
  })
  const previousDefaultValues = useRef(defaultValues)

  const isAliyun = form.watch('CaptchaProvider') === 'aliyun'
  const encryptScene = form.watch('AliyunCaptchaEncryptionEnabled')
  const providers = [
    { value: 'turnstile', label: 'Cloudflare Turnstile' },
    { value: 'aliyun', label: t('Alibaba Cloud CAPTCHA 2.0') },
  ]
  const regions = [
    { value: 'cn', label: t('China (Shanghai)') },
    { value: 'sgp', label: t('Singapore') },
  ]

  useEffect(() => {
    if (previousDefaultValues.current === defaultValues) return
    previousDefaultValues.current = defaultValues
    if (!form.formState.isDirty && !form.formState.isSubmitting) {
      form.reset(defaultValues)
    }
  }, [defaultValues, form])

  const onSubmit = async (data: BotProtectionFormValues) => {
    const aliyun = data.CaptchaProvider === 'aliyun'
    const keys: (keyof BotProtectionFormValues)[] = aliyun
      ? ['AliyunCaptchaRegion', 'AliyunCaptchaPrefix', 'AliyunCaptchaSceneId']
      : ['TurnstileSiteKey', 'TurnstileSecretKey']
    const accessKeyId = data.AliyunCaptchaAccessKeyId.trim()
    const accessKeySecret = data.AliyunCaptchaAccessKeySecret.trim()
    const encrypted = aliyun && data.AliyunCaptchaEncryptionEnabled
    const ekey = encrypted ? data.AliyunCaptchaEKey.trim() : ''
    const lifetime = encrypted
      ? data.AliyunCaptchaEncryptionTTL
      : defaultValues.AliyunCaptchaEncryptionTTL
    if (
      encrypted &&
      (!Number.isInteger(lifetime) || lifetime < 1 || lifetime > 86400)
    ) {
      form.setError(
        'AliyunCaptchaEncryptionTTL',
        { message: t('Enter a whole number from 1 to 86400.') },
        { shouldFocus: true }
      )
      return
    }
    if (
      encrypted &&
      (ekey
        ? !sceneKeySchema.safeParse(ekey).success
        : !data.AliyunCaptchaEKeyConfigured)
    ) {
      form.setError(
        'AliyunCaptchaEKey',
        {
          message: t(
            'Enter a valid Alibaba Cloud CAPTCHA encryption key (ekey).'
          ),
        },
        { shouldFocus: true }
      )
      return
    }
    if (Boolean(accessKeyId) !== Boolean(accessKeySecret)) {
      form.setError(
        accessKeyId
          ? 'AliyunCaptchaAccessKeySecret'
          : 'AliyunCaptchaAccessKeyId',
        { message: t('Enter both the AccessKey ID and AccessKey Secret.') },
        { shouldFocus: true }
      )
      return
    }
    if (
      aliyun &&
      data.TurnstileCheckEnabled &&
      !data.AliyunCaptchaCredentialsConfigured &&
      !accessKeyId
    ) {
      form.setError(
        'AliyunCaptchaAccessKeyId',
        { message: t('Enter both the AccessKey ID and AccessKey Secret.') },
        { shouldFocus: true }
      )
      return
    }
    if (aliyun && data.TurnstileCheckEnabled) {
      for (const key of [
        'AliyunCaptchaPrefix',
        'AliyunCaptchaSceneId',
      ] as const) {
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(data[key])) {
          form.setError(
            key,
            { message: t('Invalid parameters') },
            { shouldFocus: true }
          )
          return
        }
      }
    }
    // Configure the inactive provider before switching live traffic to it.
    if (!data.TurnstileCheckEnabled && defaultValues.TurnstileCheckEnabled) {
      try {
        await updateOption.mutateAsync({
          key: 'TurnstileCheckEnabled',
          value: false,
        })
      } catch {
        return
      }
    }

    for (const key of keys) {
      if (data[key] === defaultValues[key]) continue
      try {
        await updateOption.mutateAsync({ key, value: data[key] ?? '' })
      } catch {
        // useUpdateOption already displayed the error. Keep the previous provider active.
        return
      }
    }
    if (accessKeyId && accessKeySecret) {
      try {
        await updateOption.mutateAsync({
          key: 'AliyunCaptchaCredentialsSecret',
          value: JSON.stringify({
            access_key_id: accessKeyId,
            access_key_secret: accessKeySecret,
          }),
        })
        form.setValue('AliyunCaptchaCredentialsConfigured', true)
        form.setValue('AliyunCaptchaAccessKeyId', '')
        form.setValue('AliyunCaptchaAccessKeySecret', '')
      } catch {
        return
      }
    }
    if (
      aliyun &&
      (ekey ||
        encrypted !== defaultValues.AliyunCaptchaEncryptionEnabled ||
        lifetime !== defaultValues.AliyunCaptchaEncryptionTTL)
    ) {
      try {
        await updateOption.mutateAsync({
          key: 'AliyunCaptchaEncryptionSecret',
          value: JSON.stringify({
            enabled: encrypted,
            expire_time: lifetime,
            ekey: ekey || undefined,
          }),
        })
        form.setValue(
          'AliyunCaptchaEKeyConfigured',
          data.AliyunCaptchaEKeyConfigured || Boolean(ekey)
        )
        form.setValue('AliyunCaptchaEKey', '')
      } catch {
        return
      }
    }
    if (data.CaptchaProvider !== defaultValues.CaptchaProvider) {
      try {
        await updateOption.mutateAsync({
          key: 'CaptchaProvider',
          value: data.CaptchaProvider,
        })
      } catch {
        return
      }
    }
    if (data.TurnstileCheckEnabled && !defaultValues.TurnstileCheckEnabled) {
      try {
        await updateOption.mutateAsync({
          key: 'TurnstileCheckEnabled',
          value: data.TurnstileCheckEnabled,
        })
      } catch {
        return
      }
    }

    form.reset({
      ...data,
      AliyunCaptchaEncryptionTTL: lifetime,
      AliyunCaptchaEKeyConfigured:
        data.AliyunCaptchaEKeyConfigured || Boolean(ekey),
      AliyunCaptchaEKey: '',
      AliyunCaptchaCredentialsConfigured:
        data.AliyunCaptchaCredentialsConfigured ||
        Boolean(accessKeyId && accessKeySecret),
      AliyunCaptchaAccessKeyId: '',
      AliyunCaptchaAccessKeySecret: '',
    })
  }

  return (
    <SettingsSection title={t('Bot Protection')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)} autoComplete='off'>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={form.formState.isSubmitting || updateOption.isPending}
          />
          <FormField
            control={form.control}
            name='CaptchaProvider'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Provider')}</FormLabel>
                <Select
                  items={providers}
                  value={field.value}
                  onValueChange={field.onChange}
                >
                  <FormControl>
                    <SelectTrigger ref={field.ref} onBlur={field.onBlur}>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      {providers.map((provider) => (
                        <SelectItem key={provider.value} value={provider.value}>
                          {provider.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name='TurnstileCheckEnabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>
                    {isAliyun
                      ? t('Enable Alibaba Cloud CAPTCHA')
                      : t('Enable Turnstile')}
                  </FormLabel>
                  <FormDescription>
                    {isAliyun
                      ? t(
                          'Use a live Web/H5 scene. The credential is encrypted in the local data directory; keep data/aliyun-captcha.key in backups.'
                        )
                      : t(
                          'Protect login and registration with Cloudflare Turnstile'
                        )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />

          {isAliyun ? (
            <>
              <FormField
                control={form.control}
                name='AliyunCaptchaRegion'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Deployment Region')}</FormLabel>
                    <Select
                      items={regions}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger ref={field.ref} onBlur={field.onBlur}>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {regions.map((region) => (
                            <SelectItem key={region.value} value={region.value}>
                              {region.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </FormItem>
                )}
              />
              {(['AliyunCaptchaPrefix', 'AliyunCaptchaSceneId'] as const).map(
                (key) => (
                  <FormField
                    key={key}
                    control={form.control}
                    name={key}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {key === 'AliyunCaptchaPrefix'
                            ? t('CAPTCHA identity prefix')
                            : t('Scene ID')}
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            autoComplete='off'
                            maxLength={128}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )
              )}
              <FormField
                control={form.control}
                name='AliyunCaptchaAccessKeyId'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('AccessKey ID')}</FormLabel>
                    <FormControl>
                      <PasswordInput
                        {...field}
                        autoComplete='off'
                        placeholder={
                          form.getValues('AliyunCaptchaCredentialsConfigured')
                            ? t('Configured')
                            : t('Enter AccessKey ID')
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Leave both fields blank to keep the current AccessKey pair.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='AliyunCaptchaAccessKeySecret'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('AccessKey Secret')}</FormLabel>
                    <FormControl>
                      <PasswordInput
                        {...field}
                        autoComplete='new-password'
                        placeholder={
                          form.getValues('AliyunCaptchaCredentialsConfigured')
                            ? t('Configured')
                            : t('Enter AccessKey Secret')
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='AliyunCaptchaEncryptionEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Encrypt scene ID')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Save and test login before enabling encryption in Alibaba Cloud. To turn it off, disable it in Alibaba Cloud first.'
                        )}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />
              {encryptScene && (
                <>
                  <FormField
                    control={form.control}
                    name='AliyunCaptchaEKey'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Scene encryption key (ekey)')}
                        </FormLabel>
                        <FormControl>
                          <PasswordInput
                            {...field}
                            autoComplete='new-password'
                            placeholder={
                              form.getValues('AliyunCaptchaEKeyConfigured')
                                ? t('Configured')
                                : undefined
                            }
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'Copy the ekey from the CAPTCHA overview. Leave blank to keep the saved key.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name='AliyunCaptchaEncryptionTTL'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          {t('Encrypted scene ID lifetime (seconds)')}
                        </FormLabel>
                        <FormControl>
                          <Input
                            type='number'
                            min={1}
                            max={86400}
                            step={1}
                            {...safeNumberFieldProps(field)}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <FormField
                control={form.control}
                name='TurnstileSiteKey'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Site Key')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t('Your Turnstile site key')}
                        autoComplete='off'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='TurnstileSecretKey'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Secret Key')}</FormLabel>
                    <FormControl>
                      <Input
                        type='password'
                        placeholder={t('Your Turnstile secret key')}
                        autoComplete='new-password'
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </>
          )}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
