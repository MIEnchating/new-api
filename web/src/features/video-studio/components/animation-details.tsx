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
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { usePublication, type CollectionScope } from '../hooks/use-publication'
import type { SharedProject } from '../types'
import { AnimationSettings } from './animation-settings'
import { SourceFiles } from './project-code'
import { AnimationStatus, ReviewActions } from './visibility-action'

interface DetailProps {
  userId: number
  id: number
  scope: CollectionScope
  onClose: () => void
}

export function AnimationDetails(props: DetailProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('video')
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const item = usePublication(props.userId, props.id, props.scope)
  const key = ['animation-gallery', props.userId, props.scope, props.id]
  const path = `/api/animation-gallery/${props.id}`
  const params = {
    mine: props.scope === 'mine',
    review: props.scope === 'review',
  }
  const video = useQuery({
    queryKey: [...key, 'video'],
    queryFn: async ({ signal }) => {
      const response = await api.get<Blob>(`${path}/video`, {
        responseType: 'blob',
        params,
        signal,
        disableDuplicate: true,
      })
      return response.data
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const project = useQuery({
    queryKey: [...key, 'project'],
    enabled: tab !== 'video',
    queryFn: async ({ signal }) => {
      const response = await api.get(`${path}/project`, {
        params,
        signal,
        disableDuplicate: true,
      })
      return requireServerSuccess(response.data).data as SharedProject | null
    },
    gcTime: 0,
    retry: false,
    staleTime: Infinity,
  })
  useEffect(() => {
    if (!video.data) return
    const src = URL.createObjectURL(video.data)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [video.data])

  const manage = props.scope !== 'gallery'
  const title = item.data?.title ?? t('Generated video')
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
      title={
        manage ? (
          <span className='line-clamp-2 wrap-anywhere' title={title}>
            {title}
          </span>
        ) : (
          title
        )
      }
      titleClassName={
        manage ? 'min-w-0 leading-snug font-semibold' : 'pr-8 wrap-anywhere'
      }
      headerClassName={
        manage ? '-mt-1 -ml-1 flex-row items-center pr-7 sm:-mt-3' : undefined
      }
      headerActions={
        manage && (
          <>
            <Button
              className='order-first'
              size='icon-sm'
              variant='ghost'
              aria-label={t('Back to list')}
              onClick={props.onClose}
            >
              <ArrowLeft aria-hidden />
            </Button>
            {item.data && <AnimationStatus item={item.data} />}
          </>
        )
      }
      footerClassName='flex-row flex-wrap justify-end py-3 sm:py-4'
      contentClassName='sm:max-w-[min(60rem,94vw)]'
      footer={
        props.scope === 'review' &&
        item.data &&
        !item.isError && (
          <ReviewActions item={item.data} onReviewed={props.onClose} />
        )
      }
    >
      <Tabs value={tab} onValueChange={setTab} className='gap-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <TabsList>
            <TabsTrigger value='video'>{t('Video')}</TabsTrigger>
            <TabsTrigger value='code'>{t('Code')}</TabsTrigger>
            <TabsTrigger value='prompt'>{t('Animation prompt')}</TabsTrigger>
          </TabsList>
          {item.data && <AnimationSettings work={item.data} compact={manage} />}
        </div>
        <div className='relative h-[min(55dvh,32rem)]'>
          <TabsContent
            value='video'
            className='absolute inset-0 overflow-hidden rounded-lg bg-black text-white'
          >
            <div className='grid size-full place-items-center'>
              {(video.isError || failed) && (
                <p role='alert'>{t('Could not play the animation.')}</p>
              )}
              {video.isPending && <LoadingState inline />}
              {url && !failed && tab === 'video' && (
                <video
                  className='absolute inset-0 size-full object-contain'
                  controls
                  playsInline
                  autoPlay
                  muted
                  aria-label={item.data?.title ?? t('Generated video')}
                  poster={item.data?.cover}
                  src={url}
                  onError={() => setFailed(true)}
                />
              )}
            </div>
          </TabsContent>
          {tab !== 'video' && (
            <TabsContent value={tab} className='absolute inset-0'>
              {project.isPending && <LoadingState />}
              {project.isError && <p role='alert'>{t('Failed to load')}</p>}
              {project.isSuccess && !project.data && (
                <EmptyState
                  className='h-full'
                  title={t(
                    'The author did not provide code or a prompt for this animation.'
                  )}
                />
              )}
              {project.data && tab === 'code' && (
                <SourceFiles sources={project.data.files} />
              )}
              {project.data && tab === 'prompt' && (
                <div className='bg-muted/25 flex h-full items-start gap-3 overflow-auto rounded-lg border p-4'>
                  <p className='flex-1 leading-relaxed wrap-anywhere whitespace-pre-wrap'>
                    {project.data.prompt}
                  </p>
                  <CopyButton
                    value={project.data.prompt}
                    tooltip={t('Copy prompt')}
                  />
                </div>
              )}
            </TabsContent>
          )}
        </div>
      </Tabs>
    </Dialog>
  )
}
