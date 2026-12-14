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
import {
  Clapperboard,
  GalleryHorizontalEnd,
  ListChecks,
  ChevronDown,
  LoaderCircle,
  MonitorPlay,
  WandSparkles,
  PencilLine,
  RotateCcw,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { ModelGroupSelector } from '@/components/model-group-selector'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useMediaQuery } from '@/hooks/use-media-query'
import { handleServerError } from '@/lib/handle-server-error'

import { getUserGroups, getUserModels } from '../playground/api'
import { ReasoningSelect } from './components/animation-settings'
import { GenerationProgress } from './components/generation-progress'
import { PublishDialog } from './components/publish-dialog'
import { StudioPlayer } from './components/studio-player'
import { StudioStoryboard } from './components/studio-storyboard'
import { useAnimationGeneration } from './hooks/use-animation-generation'
import { useVideoPreview } from './hooks/use-video-preview'
import type { AnimationWork, ReasoningLevel, StudioDraft } from './types'

const ANIMATION_CODE_ERROR_MESSAGES = new Set([
  'The generated animation code is too large.',
  'The model omitted the soundtrack. Try again or request a silent video.',
  'The generated animation must start with a valid video specification.',
  'The generated video specification is invalid.',
  'Video duration must be between 1 and 120 seconds.',
  'Video frame rate must be between 12 and 60 fps.',
  'Video dimensions exceed the supported size or pixel count.',
  'The animation code is incomplete or invalid. Try generating it again.',
  'The model did not provide a usable renderFrame function. Try generating the animation again.',
  'The rendered video exceeds the file size limit. Try a shorter duration or a smaller frame size.',
])

export function VideoStudio({
  userId,
  onShowWorks,
  onReview,
}: {
  userId: number
  onShowWorks: () => void
  onReview?: () => void
}) {
  const { t } = useTranslation()
  const stacked = useMediaQuery('(width < 64rem)')
  const [editorOpen, setEditorOpen] = useState(true)
  const client = useQueryClient()
  // Keep a short-lived draft in memory across gallery visits, scoped to this user.
  const [saved] = useState(() =>
    client.getQueryData<StudioDraft>(['video-studio-draft', userId])
  )
  const [selectedGroup, setSelectedGroup] = useState(saved?.selectedGroup ?? '')
  const [selectedModel, setSelectedModel] = useState(saved?.selectedModel ?? '')
  const [prompt, setPrompt] = useState(saved?.prompt ?? '')
  const [effort, setEffort] = useState<ReasoningLevel>(
    saved?.effort === 'default' ? 'none' : (saved?.effort ?? 'none')
  )
  const [work, setWork] = useState<AnimationWork | null>(saved?.work ?? null)
  const program = work?.program ?? null
  const [revision, setRevision] = useState<string | null>(
    saved?.revision ?? null
  )
  const editing = revision !== null && work !== null
  const instruction = editing ? revision : prompt
  const { generate, isGenerating, cancelGeneration, draft } =
    useAnimationGeneration()
  const player = useVideoPreview(program, isGenerating)
  const {
    videoRef,
    sandboxKey,
    isRendering,
    videoUrl,
    errorMessage,
    setErrorMessage,
    backToPreview,
  } = player
  const scenes = isGenerating ? draft?.spec.scenes : player.scenes
  const busy = isGenerating || isRendering

  useEffect(() => {
    client.setQueryData<StudioDraft>(['video-studio-draft', userId], {
      prompt,
      selectedGroup,
      selectedModel,
      effort,
      revision,
      work,
    })
  }, [
    client,
    userId,
    prompt,
    selectedGroup,
    selectedModel,
    effort,
    revision,
    work,
  ])

  const groupsQuery = useQuery({
    queryKey: ['video-studio-groups', userId],
    queryFn: getUserGroups,
  })
  const groups = groupsQuery.data ?? []
  // Search in configured order only for the initial selection. Never move a
  // user who explicitly picked a group to another group's pricing.
  const candidates = groups.some((group) => group.value === selectedGroup)
    ? [selectedGroup]
    : groups.map((group) => group.value)
  const modelsQuery = useQuery({
    queryKey: ['video-studio-models', userId, candidates],
    enabled: candidates.length > 0,
    queryFn: async ({ signal }) => {
      for (const group of candidates) {
        signal.throwIfAborted()
        const available = await getUserModels(group)
        // The API supplies names without capabilities. Preserve custom aliases.
        const models = available.filter(
          ({ value }) =>
            !/(?:^|\/)(?:gpt-image|dall-e|sora|veo|imagen|whisper|tts|text-embedding)(?:[-.]|$)/i.test(
              value
            )
        )
        if (models.length) return { group, models }
      }
      return { group: candidates[0], models: [] }
    },
  })
  const effectiveGroup = modelsQuery.data?.group ?? candidates[0] ?? ''
  const models = modelsQuery.data?.models ?? []
  const effectiveModel = models.some((model) => model.value === selectedModel)
    ? selectedModel
    : (models[0]?.value ?? '')

  const handleGenerate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !instruction.trim() ||
      !effectiveModel ||
      !effectiveGroup ||
      isGenerating ||
      isRendering
    ) {
      return
    }

    if (videoRef.current && !videoRef.current.paused) videoRef.current.pause()
    setEditorOpen(false)
    setErrorMessage('')
    void generate(
      {
        model: effectiveModel,
        group: effectiveGroup,
        stream: true,
        max_tokens: 8192,
        reasoning_effort: effort,
        instruction: instruction.trim(),
        previous: editing ? work : undefined,
      },
      (next) => {
        backToPreview()
        setWork({
          group: effectiveGroup,
          model: effectiveModel,
          effort,
          prompt: editing ? work.prompt : instruction.trim(),
          program: next,
        })
        setRevision(null)
      },
      (error) => {
        setEditorOpen(true)
        const message = error instanceof Error ? error.message : ''
        if (ANIMATION_CODE_ERROR_MESSAGES.has(message)) {
          setErrorMessage(t(message))
        } else {
          handleServerError(error, t('Animation code generation failed.'))
          setErrorMessage(t('Animation code generation failed.'))
        }
      }
    )
  }

  const handleSubmitExample = () => {
    setPrompt(
      t(
        'Create a 30-second sci-fi short titled ECLIPSE. Fly past a solar eclipse and a black hole, then through a light tunnel to an alien ocean. A crystal rises and bursts into a supernova. Sync the cuts to an original electronic score.'
      )
    )
  }

  const loadingModels = groupsQuery.isLoading || modelsQuery.isLoading
  const canGenerate = Boolean(
    instruction.trim() && effectiveModel && effectiveGroup
  )
  const submitLabel = editing ? t('Apply changes') : t('Generate preview')
  const missingAudio = player.missingAudio

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Code Animation')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {onReview && (
          <Button
            size='sm'
            variant='outline'
            disabled={busy}
            onClick={() => {
              if (player.playing) {
                player.preview(undefined, player.listening, false)
              }
              onReview()
            }}
          >
            <ListChecks aria-hidden />
            {t('Animation review')}
          </Button>
        )}
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={busy}
          onClick={() => {
            if (player.playing) {
              player.preview(undefined, player.listening, false)
            }
            onShowWorks()
          }}
        >
          <GalleryHorizontalEnd aria-hidden />
          {t('My animations')}
        </Button>
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {work && player.publishOpen && player.videoBlob && videoUrl ? (
          <PublishDialog
            work={work}
            video={player.videoBlob}
            url={videoUrl}
            onClose={() => player.setPublishOpen(false)}
            onSubmitted={(id) => {
              setWork({ ...work, publicationId: id })
              player.setPublishOpen(false)
            }}
          />
        ) : null}
        <div className='mx-auto flex h-full w-full max-w-7xl flex-col gap-3 lg:max-h-[47rem] lg:min-h-[30rem]'>
          <p className='text-muted-foreground text-sm leading-relaxed max-lg:hidden'>
            {t(
              'Describe the motion and sound. Your text model writes the code, and your browser creates the video.'
            )}
          </p>
          <div className='grid min-h-0 min-w-0 flex-1 grid-rows-[max-content_minmax(18rem,1fr)] items-stretch gap-3 lg:grid-cols-[minmax(320px,0.72fr)_minmax(0,1.28fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-4 xl:gap-5'>
            <Collapsible
              open={!stacked || editorOpen}
              onOpenChange={setEditorOpen}
              render={
                <Card className='min-w-0 gap-2 max-lg:py-2.5 lg:min-h-0 lg:gap-3 lg:overflow-auto' />
              }
            >
              <CardHeader className='flex min-h-7 flex-row flex-wrap items-center justify-between gap-2'>
                <CardTitle className='flex items-center gap-2'>
                  <WandSparkles
                    aria-hidden='true'
                    className='text-primary size-4'
                  />
                  {editing ? t('Revise animation') : t('Create animation')}
                </CardTitle>
                <div className='flex items-center gap-1'>
                  {program && !isGenerating ? (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      disabled={busy}
                      onClick={() => {
                        setEditorOpen(true)
                        setRevision(editing ? null : '')
                      }}
                    >
                      {editing ? (
                        <RotateCcw aria-hidden='true' />
                      ) : (
                        <PencilLine aria-hidden='true' />
                      )}
                      {editing ? t('Cancel') : t('Revise animation')}
                    </Button>
                  ) : null}
                  {stacked ? (
                    <CollapsibleTrigger
                      render={
                        <Button type='button' variant='ghost' size='icon-sm' />
                      }
                      aria-label={
                        editorOpen ? t('Collapse panel') : t('Expand panel')
                      }
                      disabled={busy}
                    >
                      <ChevronDown
                        className={editorOpen ? 'rotate-180' : ''}
                        aria-hidden
                      />
                    </CollapsibleTrigger>
                  ) : null}
                </div>
              </CardHeader>
              <CollapsibleContent
                render={<CardContent className='flex flex-1 flex-col' />}
              >
                <form
                  className='flex-1 gap-2 max-lg:grid max-lg:grid-cols-[minmax(0,1fr)] lg:flex lg:flex-col lg:gap-3'
                  onSubmit={handleGenerate}
                >
                  <div className='flex flex-1 flex-col gap-1 max-lg:col-span-full lg:gap-2'>
                    <label
                      className='text-sm font-medium max-lg:sr-only'
                      htmlFor='video-studio-prompt'
                    >
                      {editing
                        ? t('What should change?')
                        : t('What should the video show?')}
                    </label>
                    <Textarea
                      className='bg-muted/20 field-sizing-fixed h-20 min-h-16 resize-y px-3 py-2 leading-relaxed lg:min-h-20 lg:flex-1 lg:resize-none'
                      id='video-studio-prompt'
                      maxLength={1000}
                      disabled={busy}
                      onChange={(event) => {
                        if (editing) setRevision(event.currentTarget.value)
                        else setPrompt(event.currentTarget.value)
                      }}
                      placeholder={
                        editing
                          ? t('Describe the changes to this version…')
                          : t(
                              'Describe the subject, motion, music, sound effects or duration…'
                            )
                      }
                      rows={3}
                      value={instruction}
                    />
                    <div className='text-muted-foreground flex items-center justify-between text-xs'>
                      {editing ? (
                        <span>
                          {t(
                            'The current code will be sent with your changes.'
                          )}
                        </span>
                      ) : (
                        <Button
                          disabled={busy}
                          variant='link'
                          size='xs'
                          className='px-0'
                          onClick={handleSubmitExample}
                          type='button'
                        >
                          {t('Try an example')}
                        </Button>
                      )}
                      <span>
                        {t('{{count}} / {{max}}', {
                          count: instruction.length,
                          max: 1000,
                        })}
                      </span>
                    </div>
                  </div>

                  <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(6rem,30%)] gap-2 max-lg:col-span-full'>
                    <div className='flex min-w-0 flex-col gap-2'>
                      <span className='text-sm font-medium'>
                        {t('Text model')}
                      </span>
                      <ModelGroupSelector
                        className='h-9 w-full max-w-none justify-between lg:h-10'
                        disabled={
                          groups.length === 0 || isGenerating || isRendering
                        }
                        groups={groups}
                        models={models}
                        onGroupChange={setSelectedGroup}
                        onModelChange={setSelectedModel}
                        selectedGroup={effectiveGroup}
                        selectedModel={effectiveModel}
                      />
                    </div>
                    <ReasoningSelect
                      value={effort}
                      onChange={setEffort}
                      disabled={busy}
                    />
                  </div>
                  {groupsQuery.isError || modelsQuery.isError ? (
                    <p className='text-destructive text-xs' role='alert'>
                      {t(
                        'Could not load the available models. Refresh and try again.'
                      )}
                    </p>
                  ) : null}
                  {!loadingModels &&
                  models.length === 0 &&
                  !modelsQuery.isError ? (
                    <p className='text-muted-foreground text-xs'>
                      {t('No text models are available.')}
                    </p>
                  ) : null}
                  <div className='text-muted-foreground bg-muted/45 rounded-lg px-3 py-2 text-xs leading-relaxed max-lg:col-span-full max-lg:leading-4'>
                    {t(
                      'Shared code, each scene and optional audio are billed as separate text requests. Reasoning levels vary by model. Videos render locally and become public only after approval.'
                    )}
                  </div>

                  <Button
                    className='h-9 w-full gap-2 max-lg:col-span-full lg:h-10'
                    disabled={!canGenerate || isGenerating || isRendering}
                    type='submit'
                  >
                    {isGenerating ? (
                      <LoaderCircle
                        aria-hidden='true'
                        className='size-4 motion-safe:animate-spin'
                      />
                    ) : (
                      <MonitorPlay aria-hidden='true' className='size-4' />
                    )}
                    {isGenerating ? t('Generating preview…') : submitLabel}
                  </Button>
                </form>
              </CollapsibleContent>
            </Collapsible>

            <Card className='min-h-0 min-w-0 gap-2 overflow-auto pb-3 max-lg:py-2.5'>
              <CardContent className='flex min-h-0 flex-1 flex-col gap-2'>
                {isGenerating ? (
                  <>
                    <div className='flex min-h-8 items-center gap-2'>
                      <CardTitle className='flex shrink-0 items-center gap-2'>
                        <Clapperboard
                          className='text-primary size-4'
                          aria-hidden
                        />
                        {t('Preview')}
                      </CardTitle>
                      <Badge
                        variant='secondary'
                        className='text-muted-foreground min-w-0 shrink'
                      >
                        <span className='truncate'>{effectiveModel}</span>
                      </Badge>
                      <Button
                        className='ml-auto'
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => {
                          cancelGeneration()
                          setEditorOpen(true)
                        }}
                      >
                        {t('Cancel')}
                      </Button>
                    </div>
                    <GenerationProgress
                      draft={draft}
                      prompt={instruction.trim()}
                    />
                  </>
                ) : (
                  <StudioPlayer
                    key={videoUrl ?? sandboxKey}
                    userId={userId}
                    player={player}
                    work={work}
                  />
                )}
                {isGenerating && !draft ? (
                  <div aria-hidden className='flex shrink-0 gap-1.5 px-8 py-1'>
                    {Array.from({ length: 4 }, (_, index) => (
                      <Skeleton
                        key={index}
                        className='h-12 flex-1 rounded-lg motion-reduce:animate-none'
                      />
                    ))}
                  </div>
                ) : null}
                {scenes?.length ? (
                  <StudioStoryboard
                    scenes={scenes}
                    current={
                      isGenerating ? draft?.scene?.start : player.activeScene
                    }
                    onSeek={
                      !busy && (player.isPreviewReady || videoUrl)
                        ? (time) => player.preview(time, player.listening)
                        : undefined
                    }
                  />
                ) : null}
                {isRendering ? (
                  <Progress
                    aria-label={t('Video creation progress')}
                    className='shrink-0 gap-0'
                    value={player.renderProgress}
                  />
                ) : null}
                {!busy && !videoUrl && missingAudio ? (
                  <p className='text-destructive text-xs' role='alert'>
                    {t(
                      'Sound is unavailable. Revise the soundtrack or download without audio.'
                    )}
                  </p>
                ) : null}
                {!busy && !videoUrl && player.audioError && !missingAudio ? (
                  <p className='text-destructive text-xs' role='alert'>
                    {t('Sound is unavailable.')}
                  </p>
                ) : null}
                {errorMessage ? (
                  <p className='text-destructive text-xs' role='alert'>
                    {errorMessage}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
