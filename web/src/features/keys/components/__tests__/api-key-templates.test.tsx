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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import { SmartRoutingSection } from '@/features/system-settings/models/smart-routing-section'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ApiKeyTemplatesDialog } from '../api-key-templates-dialog'
import { ApiKeysMutateDialog } from '../api-keys-mutate-dialog'
import { ApiKeysProvider } from '../api-keys-provider'
import { TemplateKeysCopyButton } from '../template-keys-copy-button'

const initialAuth = useAuthStore.getState().auth
const clients: QueryClient[] = []
afterEach(() => {
  cleanup()
  useAuthStore.setState({ auth: initialAuth })
  clients.forEach((client) => client.clear())
  clients.length = 0
  vi.restoreAllMocks()
})

function renderTemplates(role: number = ROLE.USER, withKeyDialog = false) {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'owner', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  clients.push(client)
  client.setQueryData(['status'], { default_use_auto_group: false })
  render(
    <QueryClientProvider client={client}>
      <ApiKeysProvider>
        <ApiKeyTemplatesDialog />
        {withKeyDialog && (
          <ApiKeysMutateDialog open={false} onOpenChange={() => undefined} />
        )}
      </ApiKeysProvider>
    </QueryClientProvider>
  )
}

const template = {
  id: 'claude',
  name: 'Claude',
  enabled: true,
  description: 'Claude routes',
  group_routes: [{ group: 'default', priority: 1, cooldown_seconds: 60 }],
  group_route_sticky: false,
  model_limits: ['model-a'],
}

test('ordinary users can manage templates with the key drawer mounted without privileged requests', async () => {
  const user = userEvent.setup()
  let savedTemplate = template
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: { default: { desc: 'Default', ratio: 1 } },
        },
      }
    }
    if (url === '/api/token/smart-routing-templates?owned=true') {
      return {
        data: {
          success: true,
          data: { templates: [savedTemplate], max_user_templates: 10 },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { keys: { 1: 'sk-first', 2: 'sk-second' } },
    },
  })
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const put = vi.spyOn(api, 'put').mockImplementation(async (url, body) => {
    expect(url).toBe('/api/token/smart-routing-templates')
    savedTemplate = (body as { templates: (typeof template)[] }).templates[0]
    return { data: { success: true, data: [savedTemplate] } }
  })
  renderTemplates(ROLE.USER, true)
  expect(get).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Routing templates' }))
  expect(await screen.findByText('Claude')).toBeVisible()
  expect(get).toHaveBeenCalledWith(
    '/api/token/smart-routing-templates?owned=true'
  )
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  expect(get).toHaveBeenCalledWith('/api/user/self/groups')
  expect(screen.getByRole('button', { name: 'Add template' })).toBeVisible()
  const name = screen.getByRole('textbox', { name: 'Template name' })
  await user.clear(name)
  await user.type(name, 'Personal Claude')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/token/smart-routing-templates', {
      templates: [
        {
          ...template,
          name: 'Personal Claude',
          group_routes: [{ ...template.group_routes[0], enabled: true }],
        },
      ],
    })
  )
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3))
  expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue(
    'Personal Claude'
  )
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Copy linked keys' }))
  await waitFor(() => expect(copy).toHaveBeenCalledWith('sk-first\nsk-second'))
  expect(post).toHaveBeenCalledWith('/api/token/batch/keys', {
    routing_template_id: 'claude',
  })
  expect(screen.queryByText('sk-first')).not.toBeInTheDocument()
})

test('switching personal templates preserves drafts and opens the invalid template on save', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/self/groups'
          ? { default: { ratio: 1 } }
          : {
              templates: [template, { ...template, id: 'gpt', name: 'GPT' }],
              max_user_templates: 3,
            },
    },
  }))
  const put = vi.spyOn(api, 'put')
  renderTemplates()
  await user.click(screen.getByRole('button', { name: 'Routing templates' }))
  const first = await screen.findByRole('tab', { name: 'Claude' })
  expect(first).toHaveAttribute('aria-selected', 'true')
  expect(
    screen.getByRole('tablist', { name: 'Routing templates' })
  ).toHaveClass('overflow-x-auto')
  expect(screen.getByRole('tabpanel')).toHaveClass('overflow-y-auto')
  const name = screen.getByRole('textbox', { name: 'Template name' })
  await user.clear(name)
  await user.type(name, 'Draft')
  await user.click(screen.getByRole('tab', { name: 'GPT' }))
  expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue(
    'GPT'
  )
  await user.click(screen.getByRole('tab', { name: 'Draft' }))
  expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue(
    'Draft'
  )
  await user.click(screen.getByRole('button', { name: 'Add template' }))
  expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue('')
  await user.click(screen.getByRole('tab', { name: 'GPT' }))
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  expect(await screen.findByText('Template name is required')).toBeVisible()
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(
    'Routing template #3'
  )
  expect(put).not.toHaveBeenCalled()
  await user.click(
    screen.getByRole('button', { name: 'Remove routing template' })
  )
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('GPT')
})

test('the global template editor saves model restrictions without a user quota or key copy action', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/') {
      return {
        data: {
          success: true,
          data: [
            { key: 'smart_routing_setting.enabled', value: 'true' },
            {
              key: 'smart_routing_setting.templates',
              value: JSON.stringify([template]),
            },
          ],
        },
      }
    }
    return { data: { success: true, data: ['default'] } }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  clients.push(client)
  const actions = document.createElement('div')
  render(
    <QueryClientProvider client={client}>
      <div
        ref={(node) => {
          node?.append(actions)
        }}
      />
      <SettingsPageProvider actionsContainer={actions}>
        <SmartRoutingSection
          defaultValues={{
            'smart_routing_setting.enabled': true,
            'smart_routing_setting.templates': JSON.stringify([template]),
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const input = await screen.findByRole('textbox', { name: 'Template name' })
  expect(
    screen.queryByRole('spinbutton', { name: 'Maximum user routing templates' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Copy linked keys' })
  ).not.toBeInTheDocument()
  await user.clear(input)
  await user.type(input, 'Updated template')
  const models = screen.getByRole('combobox', {
    name: 'Select models (empty for allow all)',
  })
  await user.type(models, 'model-b')
  await user.keyboard('{Enter}')
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => expect(post).toHaveBeenCalled())
  const [url, body] = post.mock.calls[0]
  expect(url).toBe('/api/option/bulk')
  const options = (body as { options: Array<{ key: string; value: string }> })
    .options
  expect(options).toHaveLength(1)
  expect(options[0].key).toBe('smart_routing_setting.templates')
  expect(JSON.parse(options[0].value)).toEqual([
    {
      ...template,
      name: 'Updated template',
      group_routes: [{ ...template.group_routes[0], enabled: true }],
      model_limits: ['model-a', 'model-b'],
    },
  ])
})

test('root users open global templates through a settings link without a duplicate dialog', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const get = vi.spyOn(api, 'get')
  const router = createRouter({
    routeTree: createRootRoute({ component: ApiKeyTemplatesDialog }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  expect(
    await screen.findByRole('link', { name: 'Routing templates' })
  ).toHaveAttribute('href', '/system-settings/models/smart-routing')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(get).not.toHaveBeenCalled()
})

test('an empty user template list renders an empty state', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { templates: [], max_user_templates: 10 },
    },
  })
  renderTemplates()
  await user.click(screen.getByRole('button', { name: 'Routing templates' }))
  expect(
    await screen.findByText('No routing templates configured')
  ).toBeVisible()
})

test('a 401 while loading templates shows retry and recovers without crashing the key page', async () => {
  const user = userEvent.setup()
  let unauthorized = true
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/token/smart-routing-templates?owned=true') {
      if (unauthorized) {
        unauthorized = false
        throw Object.assign(new Error('Unauthorized'), {
          response: { status: 401 },
        })
      }
      return {
        data: {
          success: true,
          data: { templates: [template], max_user_templates: 10 },
        },
      }
    }
    if (url === '/api/user/self/groups') {
      return { data: { success: true, data: { default: { ratio: 1 } } } }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
  renderTemplates(ROLE.USER, true)
  await user.click(screen.getByRole('button', { name: 'Routing templates' }))
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Add template' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(
    await screen.findByRole('textbox', { name: 'Template name' })
  ).toHaveValue('Claude')
})

test('copy waits for the server, blocks repeated clicks, and resets after a failure', async () => {
  const user = userEvent.setup()
  let reject: ((error: Error) => void) | undefined
  const post = vi.spyOn(api, 'post').mockImplementation(
    () =>
      new Promise((_, fail) => {
        reject = fail
      })
  )
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  vi.spyOn(toast, 'error').mockReturnValue('error')
  render(<TemplateKeysCopyButton templateID='claude' />)
  const button = screen.getByRole('button', { name: 'Copy linked keys' })
  await user.click(button)
  expect(button).toBeDisabled()
  expect(button).toHaveAttribute('aria-busy', 'true')
  await user.click(button)
  expect(post).toHaveBeenCalledTimes(1)
  reject?.(new Error('reveal denied'))
  await waitFor(() => expect(button).toBeEnabled())
  expect(copy).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalled()
})

test('empty linked keys leave the clipboard unchanged and display an empty message', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { keys: {} } },
  })
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const info = vi.spyOn(toast, 'info').mockReturnValue('empty')
  render(<TemplateKeysCopyButton templateID='empty' />)
  await user.click(screen.getByRole('button', { name: 'Copy linked keys' }))
  await waitFor(() => expect(info).toHaveBeenCalledWith('No linked keys'))
  expect(copy).not.toHaveBeenCalled()
})
