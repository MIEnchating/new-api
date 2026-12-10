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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { parseQuotaFromDollars, quotaUnitsToEditableAmount } from '@/lib/format'

import {
  REDEMPTION_VALIDATION,
  getRedemptionFormErrorMessages,
} from '../constants'
import type { RedemptionFormData, Redemption } from '../types'

// ============================================================================
// Form Schema (use getRedemptionFormSchema(t) in components for i18n messages)
// ============================================================================

export function getRedemptionFormSchema(t: TFunction) {
  const msg = getRedemptionFormErrorMessages(t)
  return z
    .object({
      random_amount: z.boolean(),
      total_amount: z.number(),
      total_count: z.number(),
      max_amount: z.number(),
      name: z
        .string()
        .min(REDEMPTION_VALIDATION.NAME_MIN_LENGTH, msg.NAME_LENGTH_INVALID)
        .max(REDEMPTION_VALIDATION.NAME_MAX_LENGTH, msg.NAME_LENGTH_INVALID),
      quota_dollars: z.number(),
      expired_time: z.date().nullable(),
      count: z.number().optional(),
      limit_one_per_user: z.boolean(),
    })
    .superRefine((data, ctx) => {
      if (!data.random_amount) {
        if (data.quota_dollars < 0) {
          ctx.addIssue({
            code: 'custom',
            path: ['quota_dollars'],
            message: t('Quota must be a positive number'),
          })
        }
        if (
          data.count !== undefined &&
          (!Number.isInteger(data.count) ||
            data.count < REDEMPTION_VALIDATION.COUNT_MIN ||
            data.count > REDEMPTION_VALIDATION.COUNT_MAX)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['count'],
            message: msg.COUNT_INVALID,
          })
        }
        return
      }
      const valid =
        Number.isSafeInteger(data.total_amount) &&
        Number.isSafeInteger(data.total_count) &&
        Number.isSafeInteger(data.max_amount) &&
        data.total_count >= 1 &&
        data.total_count <= 1000000 &&
        data.total_amount >= data.total_count &&
        data.total_amount <= 1000000000 &&
        data.max_amount >= 1 &&
        data.max_amount <= 1000000000 &&
        data.total_amount <= data.total_count * data.max_amount
      if (!valid) {
        ctx.addIssue({
          code: 'custom',
          path: ['total_amount'],
          message: t(
            'Invalid random packet: use whole amounts, 1-1000000 claims, and a total between the claim count and claim count times the maximum'
          ),
        })
      }
    })
}

export type RedemptionFormValues = {
  random_amount: boolean
  total_amount: number
  total_count: number
  max_amount: number
  name: string
  quota_dollars: number
  expired_time: Date | null
  count?: number
  limit_one_per_user: boolean
}

// ============================================================================
// Form Defaults
// ============================================================================

export const REDEMPTION_FORM_DEFAULT_VALUES: RedemptionFormValues = {
  random_amount: false,
  total_amount: 50,
  total_count: 10,
  max_amount: 10,
  name: '',
  quota_dollars: 10,
  expired_time: null,
  count: 1,
  limit_one_per_user: false,
}

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform form data to API payload
 */
export function transformFormDataToPayload(
  data: RedemptionFormValues
): RedemptionFormData {
  return {
    random_amount: data.random_amount,
    total_amount: data.random_amount ? data.total_amount : 0,
    total_count: data.random_amount ? data.total_count : 0,
    max_amount: data.random_amount ? data.max_amount : 0,
    name: data.name,
    quota: parseQuotaFromDollars(
      data.random_amount ? data.total_amount : data.quota_dollars
    ),
    expired_time: data.expired_time
      ? Math.floor(data.expired_time.getTime() / 1000)
      : 0,
    count: data.random_amount ? 1 : data.count || 1,
    limit_one_per_user: data.random_amount || data.limit_one_per_user,
  }
}

/**
 * Transform redemption data to form defaults
 */
export function transformRedemptionToFormDefaults(
  redemption: Redemption
): RedemptionFormValues {
  return {
    random_amount: redemption.random_amount ?? false,
    total_amount: redemption.total_amount ?? 50,
    total_count: redemption.total_count ?? 10,
    max_amount: redemption.max_amount ?? 10,
    name: redemption.name,
    quota_dollars: quotaUnitsToEditableAmount(redemption.quota),
    expired_time:
      redemption.expired_time > 0
        ? new Date(redemption.expired_time * 1000)
        : null,
    count: 1,
    limit_one_per_user: redemption.limit_one_per_user,
  }
}
