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
import { Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatQuota } from '@/lib/format'

import type { Subaccount } from './api'

type SubaccountListProps = {
  accounts: Subaccount[]
  busy: boolean
  onDisable: (account: Subaccount) => void
  onEnable: (account: Subaccount) => void
  onReissue: (account: Subaccount) => void
}

export function SubaccountList(props: SubaccountListProps) {
  const { t } = useTranslation()
  if (!props.accounts.length) {
    return (
      <EmptyState
        icon={Users}
        className='min-h-44 px-0'
        title={t('No subaccounts yet')}
        description={t('Enter a username to generate an initial password.')}
      />
    )
  }

  return (
    <ItemGroup
      aria-label={t('Subaccounts')}
      className='min-w-0 gap-0 self-start'
    >
      {props.accounts.map((account) => {
        const blocked = account.status !== 1
        const pending = account.initial_password_expires_at > 0
        let state = t('Enabled')
        let tone: StatusVariant = 'success'
        if (blocked || account.disabled) {
          state = t('Disabled')
          tone = 'neutral'
        } else if (pending) {
          state = t('Pending activation')
          tone = 'warning'
        }
        return (
          <Item
            key={account.user_id}
            role='listitem'
            aria-label={account.username}
            className='border-border/70 rounded-none border-0 border-b px-0 py-3.5 last:border-b-0'
          >
            <Avatar aria-hidden='true'>
              <AvatarFallback style={getUserAvatarStyle(account.username)}>
                {getUserAvatarFallback(account.username)}
              </AvatarFallback>
            </Avatar>
            <ItemContent className='min-w-0 basis-40'>
              <ItemTitle className='max-w-full flex-wrap gap-y-1'>
                <span className='break-all'>{account.username}</span>
                <StatusBadge
                  showDot
                  copyable={false}
                  type='text'
                  label={state}
                  variant={tone}
                />
              </ItemTitle>
              <ItemDescription className='text-xs tabular-nums'>
                {t('Used Quota')} · {formatQuota(account.used_quota)}
              </ItemDescription>
            </ItemContent>
            {!blocked && (
              <ItemActions className='ms-auto max-w-full flex-wrap justify-end'>
                {pending && !account.disabled && (
                  <Button
                    size='sm'
                    variant='outline'
                    className='h-auto min-h-7 whitespace-normal'
                    disabled={props.busy}
                    onClick={() => props.onReissue(account)}
                  >
                    {t('Regenerate initial password')}
                  </Button>
                )}
                <Button
                  size='sm'
                  variant='outline'
                  disabled={props.busy}
                  onClick={() =>
                    account.disabled
                      ? props.onEnable(account)
                      : props.onDisable(account)
                  }
                >
                  {account.disabled ? t('Enable') : t('Disable')}
                </Button>
              </ItemActions>
            )}
          </Item>
        )
      })}
    </ItemGroup>
  )
}
