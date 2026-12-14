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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RefreshCw, Users } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useAuthStore } from '@/stores/auth-store'

import { getTeam, listTeams } from './api'
import { TeamForm, type TeamFormAction } from './team-form'
import { TeamPanel } from './team-panel'

export function Teams() {
  const { t } = useTranslation()
  const userId = useAuthStore((s) => s.auth.user?.id)
  const client = useQueryClient()
  const [selected, setSelected] = useState<number>()
  const [form, setForm] = useState<TeamFormAction>()
  const key = ['teams', userId]
  const list = useQuery({
    queryKey: key,
    queryFn: listTeams,
    enabled: !!userId,
    refetchOnWindowFocus: true,
  })
  const teams = list.data ?? []
  const options = teams.map((team) => ({ label: team.name, value: team.id }))
  const current = teams.find((team) => team.id === selected) ?? teams[0]
  const detail = useQuery({
    queryKey: [...key, current?.id],
    queryFn: () => getTeam(current.id),
    enabled: !!current,
    refetchOnWindowFocus: true,
    gcTime: 0,
  })
  const refresh = () => client.invalidateQueries({ queryKey: key })
  let content
  if (list.isError) {
    content = <ErrorState onRetry={() => void list.refetch()} />
  } else if (list.isPending) {
    content = <LoadingState />
  } else if (!current) {
    content = (
      <EmptyState
        bordered
        icon={Users}
        title={t('No teams yet')}
        description={t('Create a team to share your balance with subaccounts.')}
      />
    )
  } else {
    content = (
      <div className='@container mx-auto w-full max-w-screen-2xl'>
        {detail.isPending && <LoadingState />}
        {detail.isError && <ErrorState onRetry={() => void refresh()} />}
        {detail.isSuccess && userId && (
          <TeamPanel
            key={current.id}
            team={detail.data}
            onRename={() => setForm({ type: 'rename', team: detail.data })}
            onRefresh={() => detail.refetch()}
            onExit={() => {
              client.setQueryData<typeof teams>(key, (old) =>
                old?.filter((team) => team.id !== current.id)
              )
              setSelected(undefined)
              void client.invalidateQueries({ queryKey: key, exact: true })
            }}
          />
        )}
      </div>
    )
  }
  return (
    <>
      <SectionPageLayout stackActionsOnMobile={teams.length > 1}>
        <SectionPageLayout.Title>
          {t('Team management')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          {current && teams.length > 1 && (
            <Select
              items={options}
              value={current.id}
              onValueChange={(id) => setSelected(id ?? undefined)}
            >
              <SelectTrigger
                size='sm'
                aria-label={t('Switch team')}
                className='w-44 max-sm:w-full'
              >
                <SelectValue className='min-w-0'>
                  <span className='truncate'>{current.name}</span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span className='break-all whitespace-normal'>
                      {option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            aria-label={t('Refresh')}
            variant='outline'
            size='icon-sm'
            disabled={list.isFetching || detail.isFetching}
            onClick={() => void refresh()}
          >
            <RefreshCw />
          </Button>
          <Button
            size='sm'
            variant={current ? 'outline' : 'default'}
            onClick={() => setForm({ type: 'create' })}
          >
            <Plus />
            {t('Create team')}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>{content}</SectionPageLayout.Content>
      </SectionPageLayout>
      {form && (
        <TeamForm
          action={form}
          onClose={() => setForm(undefined)}
          onSaved={(team) => {
            setForm(undefined)
            client.setQueryData<typeof teams>(key, (old) => [
              team,
              ...(old ?? []).filter((item) => item.id !== team.id),
            ])
            setSelected(team.id)
            void refresh()
          }}
        />
      )}
    </>
  )
}
