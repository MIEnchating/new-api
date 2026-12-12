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
import { Badge } from '@/components/ui/badge'
import { TabsTrigger } from '@/components/ui/tabs'

export const monitorGroupListClass =
  'w-full max-w-full min-w-0 [scrollbar-width:none] flex-nowrap justify-start gap-1.5 overflow-x-auto rounded-none bg-transparent p-1 group-data-horizontal/tabs:h-auto [&::-webkit-scrollbar]:hidden'

export function MonitorGroupTab(props: {
  value: string
  label: string
  count: string
  accessibleLabel: string
}) {
  return (
    <TabsTrigger
      value={props.value}
      aria-label={props.accessibleLabel}
      className='group/group-tab hover:bg-muted data-active:border-primary/30 data-active:bg-primary/10 data-active:text-foreground dark:data-active:border-primary/30 dark:data-active:bg-primary/15 h-9 flex-none gap-2 rounded-md px-3 group-data-[variant=default]/tabs-list:data-active:shadow-none'
    >
      <span className='max-w-32 truncate sm:max-w-48' title={props.label}>
        {props.label}
      </span>
      <Badge
        aria-hidden='true'
        variant='secondary'
        className='bg-muted text-muted-foreground group-data-active/group-tab:bg-primary group-data-active/group-tab:text-primary-foreground h-5 min-w-5 rounded-md px-1.5 text-[11px] tabular-nums'
      >
        {props.count}
      </Badge>
    </TabsTrigger>
  )
}
