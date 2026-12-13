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
import type { TeamAction } from '@/features/auth/secure-verification'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type Team = { id: number; name: string }
export type Subaccount = {
  user_id: number
  username: string
  disabled: boolean
  status: number
  used_quota: number
  initial_password_expires_at: number
}
export type TeamDetails = Team & {
  quota: number
  subaccounts: Subaccount[] | null
}
export type IssuedPassword = { username: string; password: string }
export type TeamChange = TeamAction | { action: 'disable'; user_id: number }

type Response<T> = { success: boolean; data: T }

export async function listTeams() {
  return requireServerSuccess(
    (await api.get<Response<Team[]>>('/api/teams')).data
  ).data
}

export async function getTeam(id: number) {
  const res = await api.get<Response<TeamDetails>>(`/api/teams/${id}`, {
    disableDuplicate: true,
  })
  return requireServerSuccess(res.data).data
}

export async function saveTeam(
  action: 'create' | 'rename',
  value: string,
  id?: number
): Promise<Team> {
  if (action === 'rename') {
    if (!id) throw new Error('Invalid parameters')
    requireServerSuccess(
      (await api.put(`/api/teams/${id}`, { name: value })).data
    )
    return { id, name: value }
  }
  const res = await api.post<Response<Team>>('/api/teams', { name: value })
  return requireServerSuccess(res.data).data
}

export async function updateTeam(
  id: number,
  change: TeamChange,
  proof?: string
) {
  const path = `/api/teams/${id}`
  const config = proof ? { headers: { 'X-Security-Proof': proof } } : undefined
  if (change.action === 'disband') {
    requireServerSuccess((await api.delete(path, config)).data)
    return
  }
  const res = await api.post<Response<IssuedPassword>>(
    `${path}/subaccounts`,
    change,
    config
  )
  const result = requireServerSuccess(res.data).data
  if (change.action === 'create' || change.action === 'reissue') return result
}
