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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import {
  updatePasskeyDomains,
  updateGroupSettings,
  updateSystemOption,
  updateSystemOptionsBulk,
} from '../api'
import type {
  UpdateGroupSettingsRequest,
  UpdateOptionRequest,
  UpdateOptionResponse,
  UpdateOptionsBulkRequest,
  UpdatePasskeyDomainsRequest,
} from '../types'

export const SYSTEM_OPTION_TOAST_ID = 'system-option-update'

export type UpdateOptionMutationRequest = UpdateOptionRequest & {
  notificationMode?: 'default' | 'silent'
}

export function shouldShowUpdateOptionNotification(
  request: UpdateOptionMutationRequest
): boolean {
  return request.notificationMode !== 'silent'
}

export function requireSuccessfulOptionUpdate(
  response: UpdateOptionResponse
): UpdateOptionResponse {
  if (!response.success) {
    throw createServerError(response, i18next.t('Failed to update setting'))
  }
  return response
}

// Configuration keys that require status refresh
const STATUS_RELATED_KEYS = new Set([
  'CaptchaProvider',
  'AliyunCaptchaRegion',
  'AliyunCaptchaPrefix',
  'AliyunCaptchaSceneId',
  'AliyunCaptchaEncryptionSecret',
  'TurnstileCheckEnabled',
  'TurnstileSiteKey',
  'HeaderNavModules',
  'general_setting.docs_link',
  'general_setting.color_preset',
  'general_setting.homepage_template',
  'general_setting.partnership_link',
  'general_setting.media_workspace_link',
  'Logo',
  'SystemName',
  'Footer',
  'SidebarModulesAdmin',
  'Notice',
  'console_setting.announcements',
  'console_setting.announcements_enabled',
  'LogConsumeEnabled',
  'log_setting.user_export_enabled',
  'log_setting.max_range_days',
  'QuotaPerUnit',
  'USDExchangeRate',
  'DisplayInCurrencyEnabled',
  'DisplayTokenStatEnabled',
  'general_setting.quota_display_type',
  'general_setting.custom_currency_symbol',
  'general_setting.custom_currency_exchange_rate',
  'oidc.display_name',
  'ServerAddress',
  'passkey.enabled',
  'passkey.rp_id',
  'passkey.legacy_rp_ids',
  'passkey.origins',
  'QuotaRemindEnabled',
  'QuotaRemindThreshold',
  'QuotaForInviter',
  'QuotaForInvitee',
  'InviteRechargeRebateRatio',
  'AffiliateUsageReward',
])

export function shouldRefreshStatusForOption(key: string): boolean {
  return STATUS_RELATED_KEYS.has(key)
}

export function useUpdateOption() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      notificationMode: _,
      ...request
    }: UpdateOptionMutationRequest) =>
      requireSuccessfulOptionUpdate(await updateSystemOption(request)),
    onSuccess: (_data, variables) => {
      // Always refresh system-options
      queryClient.invalidateQueries({ queryKey: ['system-options'] })
      if (variables.key === 'smart_routing_setting.max_user_templates') {
        queryClient.invalidateQueries({
          queryKey: ['token-smart-routing-templates'],
        })
      }

      if (variables.key === 'CustomMenuPages') {
        queryClient.invalidateQueries({ queryKey: ['custom-menu-pages'] })
      }

      if (variables.key === 'ModelSquareVendorOrder') {
        queryClient.invalidateQueries({ queryKey: ['pricing'] })
      }

      if (variables.key === 'Notice') {
        queryClient.invalidateQueries({ queryKey: ['notice'] })
      }

      // If updating frontend-display-related config, also refresh status
      let refresh: Promise<void> | undefined
      if (shouldRefreshStatusForOption(variables.key)) {
        refresh = queryClient.invalidateQueries({ queryKey: ['status'] })
        try {
          window.localStorage.removeItem('status')
        } catch {
          /* empty */
        }
      }

      if (shouldShowUpdateOptionNotification(variables)) {
        toast.success(i18next.t('Setting updated successfully'), {
          id: SYSTEM_OPTION_TOAST_ID,
        })
      }
      // Keep the preview visible until the published homepage is available.
      if (variables.key === 'general_setting.homepage_template') return refresh
    },
    onError: (error: Error, variables) => {
      if (shouldShowUpdateOptionNotification(variables)) {
        handleServerError(error, i18next.t('Failed to update setting'), {
          id: SYSTEM_OPTION_TOAST_ID,
        })
      }
    },
  })
}

export function useUpdateOptionsBulk() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (request: UpdateOptionsBulkRequest) =>
      requireSuccessfulOptionUpdate(await updateSystemOptionsBulk(request)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['system-options'] })
      queryClient.invalidateQueries({ queryKey: ['request-policy'] })
      queryClient.invalidateQueries({ queryKey: ['channel-ops'] })
      queryClient.invalidateQueries({
        queryKey: ['token-smart-routing-templates'],
      })
      queryClient.invalidateQueries({ queryKey: ['api-key'] })
      queryClient.invalidateQueries({ queryKey: ['keys'] })
    },
  })
}

export function useUpdateGroupSettings() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (request: UpdateGroupSettingsRequest) =>
      requireSuccessfulOptionUpdate(await updateGroupSettings(request)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['system-options'] })
      queryClient.invalidateQueries({ queryKey: ['groups'] })
      queryClient.invalidateQueries({ queryKey: ['user-group-names'] })
      queryClient.invalidateQueries({ queryKey: ['users'] })
      queryClient.invalidateQueries({ queryKey: ['keys'] })
      queryClient.invalidateQueries({ queryKey: ['user-groups'] })
      queryClient.invalidateQueries({ queryKey: ['token-auto-groups'] })
      queryClient.invalidateQueries({ queryKey: ['channels'] })
      queryClient.invalidateQueries({ queryKey: ['admin-subscription-plans'] })
      toast.success(i18next.t('Setting updated successfully'), {
        id: SYSTEM_OPTION_TOAST_ID,
      })
    },
    onError: (error: Error) => {
      handleServerError(error, i18next.t('Failed to update setting'), {
        id: SYSTEM_OPTION_TOAST_ID,
      })
    },
  })
}

export function useUpdatePasskeyDomains() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (request: UpdatePasskeyDomainsRequest) => {
      const result = await updatePasskeyDomains(request)
      if (
        result.code === 'PASSKEY_RP_ID_REMOVAL_CONFIRMATION_REQUIRED' &&
        result.data
      ) {
        return result
      }
      return requireServerSuccess(result)
    },
    onSuccess: (result, request) => {
      if (request.preview || !result.success) return
      queryClient.invalidateQueries({ queryKey: ['system-options'] })
      queryClient.invalidateQueries({ queryKey: ['status'] })
      try {
        window.localStorage.removeItem('status')
      } catch {
        /* Storage may be disabled. */
      }
      toast.success(i18next.t('Setting updated successfully'))
    },
    onError: (error: Error) =>
      handleServerError(error, i18next.t('Failed to update setting')),
  })
}
