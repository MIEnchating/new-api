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
import type { LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'

type InvoiceConfigDialogProps = Omit<
  ComponentProps<typeof Dialog>,
  'trigger'
> & {
  icon: LucideIcon
  triggerLabel: string
}

export function InvoiceConfigDialog(props: InvoiceConfigDialogProps) {
  const { icon: Icon, triggerLabel, title, ...dialog } = props
  return (
    <Dialog
      {...dialog}
      headerClassName='border-b pb-3 pe-7'
      titleClassName='flex items-center gap-2.5 font-semibold leading-snug'
      footerClassName='flex-row flex-wrap justify-end sm:py-4'
      title={
        <>
          <IconBadge tone='primary' size='title'>
            <Icon />
          </IconBadge>
          {title}
        </>
      }
      trigger={
        <Button
          variant='outline'
          title={triggerLabel}
          className='max-sm:size-9 max-sm:p-0'
        >
          <Icon aria-hidden='true' />
          <span className='max-sm:sr-only'>{triggerLabel}</span>
        </Button>
      }
    />
  )
}
