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
import { Check, ImageIcon, MessageSquare, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Toggle } from '@/components/ui/toggle'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { isMagpieImageModel } from '../../lib/magpie'

interface Props {
  models: string[]
  modelKinds: ReadonlyMap<string, 'chat' | 'image' | 'other'>
  excluded: Set<string>
  onExcludedChange: (excluded: Set<string>) => void
  onAdd: (model: string) => void
  loading: boolean
  failed: boolean
  discover: boolean
  overLimit: boolean
}

export function MagpieModels(props: Props) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const query = search.trim()
  const filter = query.toLowerCase()
  const canAdd = query && !query.includes(',') && !props.models.includes(query)
  const groups = [
    { label: t('General models'), icon: MessageSquare, ids: [] as string[] },
    { label: t('Image models'), icon: ImageIcon, ids: [] as string[] },
  ]
  for (const id of props.models) {
    const kind = props.modelKinds.get(id)
    const image = kind ? kind === 'image' : isMagpieImageModel(id)
    groups[image ? 1 : 0].ids.push(id)
  }

  function select(ids: string[], selected: boolean) {
    const next = new Set(props.excluded)
    for (const id of ids) {
      if (selected) next.delete(id)
      else next.add(id)
    }
    props.onExcludedChange(next)
  }

  if (props.loading) {
    return <LoadingState inline size='sm' message={t('Loading...')} />
  }

  return (
    <div className='min-w-0 space-y-3 border-t pt-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='text-sm font-medium'>{t('Models')}</span>
        <form
          className='ml-auto flex max-w-full min-w-0 flex-1 items-center justify-end gap-1.5'
          onSubmit={(event) => {
            event.preventDefault()
            if (!canAdd) return
            props.onAdd(query)
            select([query], true)
            setSearch('')
          }}
        >
          <Input
            value={search}
            type='search'
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('Search or add a model')}
            aria-label={t('Search or add a model')}
            className='h-8 min-w-0 sm:max-w-56'
          />
          {canAdd && (
            <Button
              type='submit'
              variant='outline'
              size='sm'
              aria-label={t('Add model')}
            >
              <Plus />
              <span className='hidden sm:inline'>{t('Add model')}</span>
            </Button>
          )}
        </form>
      </div>
      {props.failed && (
        <p className='text-destructive text-xs'>{t('Failed to load models')}</p>
      )}
      {groups.map(({ label, icon: Icon, ids }) => {
        if (!ids.length) return null
        const visible = ids.filter((id) => id.toLowerCase().includes(filter))
        const selected = ids.filter((id) => !props.excluded.has(id)).length
        return (
          <div
            key={label}
            role='group'
            aria-label={label}
            className='space-y-1.5'
          >
            <div className='flex flex-wrap items-center gap-x-2'>
              <Icon className='text-muted-foreground size-4' />
              <span className='text-sm font-medium'>{label}</span>
              <span className='text-muted-foreground text-xs tabular-nums'>
                {formatNumber(selected)} / {formatNumber(ids.length)}
              </span>
              <div className='ml-auto flex'>
                <Button
                  variant='ghost'
                  size='xs'
                  disabled={selected === ids.length}
                  onClick={() => select(ids, true)}
                >
                  {t('Select all')}
                </Button>
                <Button
                  variant='ghost'
                  size='xs'
                  disabled={!selected}
                  onClick={() => select(ids, false)}
                >
                  {t('Deselect all')}
                </Button>
              </div>
            </div>
            <div className='-m-1 flex max-h-60 flex-wrap gap-1.5 overflow-y-auto p-1 sm:max-h-[6.5rem]'>
              {!visible.length && (
                <span className='text-muted-foreground text-xs'>
                  {t('No models match your search')}
                </span>
              )}
              {visible.map((id) => {
                const active = !props.excluded.has(id)
                return (
                  <Toggle
                    key={id}
                    size='sm'
                    variant='outline'
                    pressed={active}
                    onPressedChange={(value) => select([id], value)}
                    className={cn(
                      'max-w-full rounded-full text-xs',
                      active
                        ? 'border-primary/35 text-foreground aria-pressed:bg-primary/10 hover:aria-pressed:bg-primary/15'
                        : 'text-muted-foreground border-dashed'
                    )}
                  >
                    <Check
                      className={cn(
                        'text-primary size-3',
                        !active && 'invisible'
                      )}
                    />
                    <span className='truncate' title={id}>
                      {id}
                    </span>
                  </Toggle>
                )
              })}
            </div>
          </div>
        )
      })}
      {props.discover && (
        <p className='text-muted-foreground text-xs'>
          {t('Magpie will fetch the available models automatically.')}
        </p>
      )}
      {props.overLimit && (
        <p role='alert' className='text-destructive text-xs'>
          {t('Select up to 200 models or import all available models.')}
        </p>
      )}
      {props.models.length > 0 &&
        props.models.every((id) => props.excluded.has(id)) && (
          <p role='alert' className='text-destructive text-xs'>
            {t('No models selected')}
          </p>
        )}
    </div>
  )
}
