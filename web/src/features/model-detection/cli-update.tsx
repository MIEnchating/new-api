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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  SecureVerificationDialog,
  useSecureVerification,
} from '@/features/auth/secure-verification'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { getServerErrorMessage } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { getDetectionCLIVersion, updateDetectionCLI } from './api'

export function ModelDetectionCLIUpdate() {
  const { t } = useTranslation()
  const isRoot = useAuthStore(
    (state) => state.auth.user?.role === ROLE.SUPER_ADMIN
  )
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const queryClient = useQueryClient()
  const verification = useSecureVerification()
  const version = useQuery({
    queryKey: ['model-detection-cli'],
    queryFn: ({ signal }) => getDetectionCLIVersion(signal),
    enabled: isRoot && open,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { errorToast: false },
  })
  const update = useMutation({
    mutationFn: async (target: string) => {
      const proof = await verification.requestVerification({
        scope: 'model_detection.cli.update',
        context: { version: target },
        title: t('Verify to update the CLI'),
      })
      if (!proof) return false
      setConfirm(false)
      await updateDetectionCLI(target, proof.proof_token)
      return true
    },
    onSuccess: (updated, target) => {
      if (!updated) return
      queryClient.setQueryData(['model-detection-cli'], {
        current_version: target,
        latest_version: target,
        update_available: false,
        can_update: true,
      })
      void queryClient.invalidateQueries({
        queryKey: ['model-detection-challenges'],
      })
      toast.success(t('Model detection CLI updated.'))
    },
    onError: (error) => handleServerError(error),
  })

  if (!isRoot) return null

  return (
    <>
      <Button variant='outline' onClick={() => setOpen(true)}>
        {t('CLI updates')}
      </Button>
      <Dialog
        open={open && !confirm && !verification.isActive}
        onOpenChange={(next) => {
          if (!update.isPending) setOpen(next)
        }}
        showCloseButton={!update.isPending}
        title={t('Model detection CLI')}
        description={t(
          'Updates apply to this server. Existing detection tasks keep their version. No restart is required.'
        )}
        footer={
          <>
            <Button
              variant='outline'
              disabled={version.isFetching || update.isPending}
              onClick={() => void version.refetch()}
            >
              {t('Check for updates')}
            </Button>
            <Button
              disabled={
                !version.data?.update_available ||
                !version.data.can_update ||
                version.isFetching ||
                version.isError ||
                update.isPending
              }
              onClick={() => setConfirm(true)}
            >
              {update.isPending ? t('Updating…') : t('Update CLI')}
            </Button>
          </>
        }
      >
        <div className='space-y-4' aria-live='polite'>
          {version.isFetching && (
            <LoadingState message={t('Checking for updates…')} />
          )}
          {version.isError && (
            <ErrorState title={getServerErrorMessage(version.error)} />
          )}
          {version.data && (
            <>
              <dl className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm'>
                <dt>{t('Current version')}</dt>
                <dd className='break-all'>
                  {version.data.current_version || t('Unknown')}
                </dd>
                <dt>{t('Latest version')}</dt>
                <dd className='break-all'>{version.data.latest_version}</dd>
              </dl>
              {!version.data.can_update && (
                <p className='text-muted-foreground text-sm'>
                  {t('Online updates require Node.js and npm on the server.')}
                </p>
              )}
              {!version.data.update_available && (
                <p className='text-sm'>{t('Already up to date.')}</p>
              )}
            </>
          )}
          {update.isPending && <LoadingState message={t('Updating…')} />}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirm && !verification.isActive}
        onOpenChange={setConfirm}
        title={t('Update CLI')}
        desc={t(
          'Install lmfpd {{version}} from npm? The current version stays active if the update fails.',
          {
            version: version.data?.latest_version,
          }
        )}
        confirmText={t('Update CLI')}
        isLoading={update.isPending}
        handleConfirm={() => {
          if (version.data) update.mutate(version.data.latest_version)
        }}
      />
      <SecureVerificationDialog {...verification.dialogProps} />
    </>
  )
}
