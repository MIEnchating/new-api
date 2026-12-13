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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { saveTeam, type Team } from './api'
import { teamNameSchema } from './lib/form'

export type TeamFormAction = { type: 'create' } | { type: 'rename'; team: Team }

export function TeamForm(props: {
  action: TeamFormAction
  onClose: () => void
  onSaved: (team: Team) => void
}) {
  const { t } = useTranslation()
  const action = props.action
  const team = action.type === 'rename' ? action.team : undefined
  const title = {
    create: t('Create team'),
    rename: t('Rename'),
  }[action.type]
  const form = useForm({
    resolver: zodResolver(teamNameSchema),
    defaultValues: { value: team?.name ?? '' },
  })
  const save = useMutation({
    gcTime: 0,
    mutationFn: () =>
      saveTeam(action.type, form.getValues('value').trim(), team?.id),
    onSuccess: props.onSaved,
    onError: (error) =>
      form.setError(
        'value',
        { message: getServerErrorMessage(error) },
        { shouldFocus: true }
      ),
  })
  return (
    <Dialog
      open
      title={title}
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.onClose()
      }}
      contentClassName='sm:max-w-md'
      footer={
        <>
          <Button
            variant='outline'
            disabled={save.isPending}
            onClick={props.onClose}
          >
            {t('Cancel')}
          </Button>
          <Button type='submit' form='team-form' disabled={save.isPending}>
            {team ? t('Save') : title}
          </Button>
        </>
      }
    >
      <Form {...form}>
        <form id='team-form' onSubmit={form.handleSubmit(() => save.mutate())}>
          <FormField
            control={form.control}
            name='value'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Team name')}</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    readOnly={save.isPending}
                    autoComplete='off'
                    autoCapitalize='none'
                    spellCheck={false}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </form>
      </Form>
    </Dialog>
  )
}
