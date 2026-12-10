import type { ApiResponse } from '@/features/wallet/types'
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
import { api } from '@/lib/api'

export interface AffiliateBackfillRequest {
  inviter_id: number
  invitee_id: number
  reason: string
}

export interface AffiliateBackfillResult {
  inviter_id: number
  inviter_username: string
  invitee_id: number
  invitee_username: string
  bind_relation: boolean
  registration_quota: number
  first_topup_quota: number
  wallet_usage_quota: number
  invitee_quota: number
  reward_count: number
  unverified_logs: number
}

export async function backfillAffiliateRelation(
  input: AffiliateBackfillRequest,
  preview: boolean
): Promise<ApiResponse<AffiliateBackfillResult>> {
  const path = preview
    ? '/api/user/aff/backfill/preview'
    : '/api/user/aff/backfill'
  const response = await api.post<ApiResponse<AffiliateBackfillResult>>(
    path,
    input
  )
  return response.data
}
