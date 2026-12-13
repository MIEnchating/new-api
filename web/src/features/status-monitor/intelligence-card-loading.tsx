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
import { BrainCircuit, Clock3 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

export function IntelligenceCardLoading(props: {
  label: string
  progressLabel: string
  value: number | null
  pending?: boolean
}) {
  const StatusIcon = props.pending ? Clock3 : BrainCircuit
  return (
    <div
      className={cn(
        'absolute inset-0 flex flex-col items-center justify-center gap-4',
        props.pending
          ? 'text-muted-foreground'
          : 'text-primary bg-primary/3 dark:text-[color-mix(in_oklab,var(--primary),white_35%)]'
      )}
    >
      <div
        aria-hidden='true'
        className='absolute inset-0 bg-[radial-gradient(currentColor_1px,transparent_1px)] mask-radial-from-10% mask-radial-to-70% bg-size-[16px_16px] bg-center opacity-20'
      />
      <div className='bg-card relative grid size-14 place-items-center rounded-2xl border border-current/20 shadow-xs ring-6 ring-current/5'>
        <StatusIcon aria-hidden='true' className='size-7' strokeWidth={1.6} />
      </div>
      <Badge
        variant='ghost'
        className='text-foreground relative h-auto px-0 py-0 text-sm font-medium'
      >
        {props.label}
      </Badge>
      <Progress
        value={props.value}
        aria-label={props.progressLabel}
        className='w-2/5 max-w-40 [&_[data-slot=progress-indicator]]:rounded-full [&_[data-slot=progress-indicator]]:bg-current [&_[data-slot=progress-indicator][data-indeterminate]]:w-1/3 [&_[data-slot=progress-indicator][data-indeterminate]]:motion-safe:animate-[intelligence-progress_1.4s_ease-in-out_infinite_alternate] [&_[data-slot=progress-track]]:bg-current/15'
      />
    </div>
  )
}
