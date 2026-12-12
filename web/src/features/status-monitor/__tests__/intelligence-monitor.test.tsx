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
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { SettingsPageProvider } from '@/features/system-settings/components/settings-page-context'
import { IntelligenceHistory } from '@/features/system-settings/operations/intelligence-history'
import {
  IntelligenceSettingsSection,
  IntelligenceSettings,
} from '@/features/system-settings/operations/intelligence-settings-section'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh.json'
import { api } from '@/lib/api'

import {
  intelligenceConfigSchema,
  type IntelligenceMonitorData,
  type IntelligenceTask,
} from '../intelligence-api'
import {
  inspectIntelligenceHtml,
  intelligencePreviewDocument,
} from '../intelligence-html'
import { IntelligenceMonitor } from '../intelligence-monitor'
import { IntelligencePreview } from '../intelligence-preview'

const animation = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>@keyframes ride {to {transform:rotate(360deg)}} svg {width:100%}</style></head><body><svg viewBox="0 0 100 100"><circle r="10"/></svg></body></html>`
afterEach(() => {
  cleanup()
  document
    .querySelectorAll('[data-test-actions]')
    .forEach((node) => node.remove())
})

it('checks the requested HTML contract without treating prose or external assets as compliant', () => {
  expect(inspectIntelligenceHtml(animation)).toEqual({
    completeHtml: true,
    inlineSvg: true,
    animation: true,
    selfContained: true,
    responsive: true,
  })
  expect(
    inspectIntelligenceHtml(
      `Here is your code:\n\`\`\`html\n${animation}\n\`\`\``
    ).completeHtml
  ).toBe(false)
  expect(
    inspectIntelligenceHtml(
      '<html><img src="https://example.com/pelican.png"></html>'
    ).selfContained
  ).toBe(false)
  expect(
    inspectIntelligenceHtml(
      '<html><style>@import "./animation.css";</style></html>'
    ).selfContained
  ).toBe(false)
  expect(
    inspectIntelligenceHtml(
      '<html><img src="data:image/png;base64,AA=="><svg><use href="#bird"/></svg></html>'
    ).selfContained
  ).toBe(true)
  expect(
    inspectIntelligenceHtml(
      '<html><body>Sorry, I cannot do this.</body></html>'
    )
  ).toMatchObject({ inlineSvg: false, animation: false, responsive: false })
})

it('places restrictive CSP before generated scripts and removes embedded pages and navigation', () => {
  const source = intelligencePreviewDocument(
    `<html><head><base href="https://example.com"><meta http-equiv="refresh" content="0;url=https://example.com"><script>requestAnimationFrame(()=>{})</script></head><body><iframe srcdoc="test"></iframe><object data="x"></object><a href="https://example.com">link</a><svg viewBox="0 0 10 10"></svg></body></html>`
  )
  const parsed = new DOMParser().parseFromString(source, 'text/html')
  expect(parsed.head.firstElementChild?.getAttribute('http-equiv')).toBe(
    'Content-Security-Policy'
  )
  expect(parsed.head.firstElementChild?.getAttribute('content')).toContain(
    "connect-src 'none'"
  )
  expect(parsed.head.firstElementChild?.getAttribute('content')).not.toContain(
    'https:'
  )
  expect(
    parsed.querySelector('base, iframe, object, meta[http-equiv="refresh"]')
  ).toBeNull()
  expect(parsed.querySelector('a')?.hasAttribute('href')).toBe(false)
  expect([...parsed.querySelectorAll('script')].at(-1)?.textContent).toBe(
    'requestAnimationFrame(()=>{})'
  )
  expect(parsed.querySelector('svg')).not.toBeNull()
})

it('keeps the selected model and Manxue AI source after saving and reopening', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          models: ['test-model'],
          endpoint: 'openai-response',
          enabled: false,
          times: [],
        },
      ],
      questions: [{ name: 'Local prompt', prompt: 'Generate a drawing' }],
    },
    catalog: { default: ['test-model'] },
    history: [],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: { success: true, data },
  }))
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const config = intelligenceConfigSchema.parse(body)
    data.config = config
    return { data: { success: true, data: config } }
  })
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const client = new QueryClient()
  const user = userEvent.setup()
  const page = (
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettingsSection />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const view = render(page)

  await screen.findByRole('combobox', {
    name: 'Test questions',
  })
  const endpoint = screen.getByRole('combobox', { name: 'API Endpoint' })
  expect(endpoint).toBeEnabled()
  await user.click(
    screen.getByRole('combobox', { name: 'Intelligence test source' })
  )
  await user.click(await screen.findByRole('option', { name: 'Manxue AI' }))

  expect(screen.getByText('test-model')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'API Endpoint' })).toBe(endpoint)
  expect(endpoint).toBeDisabled()
  expect(endpoint).toHaveTextContent('OpenAI Responses API')
  expect(
    screen.getByRole('combobox', { name: 'Reasoning Effort' })
  ).toHaveTextContent('Low')
  const benchmark = screen.getByRole('combobox', { name: 'External test type' })
  expect(benchmark).toHaveTextContent('Candy test')
  expect(
    screen.queryByRole('combobox', { name: 'Test questions' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByLabelText('External model API key')
  ).not.toBeInTheDocument()

  await user.click(benchmark)
  await user.click(await screen.findByRole('option', { name: 'Creative test' }))
  const effort = screen.getByRole('combobox', { name: 'Reasoning Effort' })
  expect(effort).not.toHaveAttribute('data-placeholder')
  await user.click(effort)
  expect(
    screen.getAllByRole('option').map((option) => option.textContent)
  ).toEqual(['Low', 'Medium', 'High'])
  await user.click(screen.getByRole('option', { name: 'Medium' }))
  await user.click(effort)
  await user.click(await screen.findByRole('option', { name: 'Low' }))
  expect(effort).toHaveTextContent('Low')
  expect(effort).not.toHaveAttribute('data-placeholder')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/status-monitor/intelligence',
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            mode: 'external',
            models: ['test-model'],
            benchmark: 'creative',
            endpoint: 'openai-response',
            question_indexes: [0],
            reasoning_effort: 'low',
          }),
        ],
      })
    )
  )
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  expect(
    screen.getByRole('combobox', { name: 'Intelligence test source' })
  ).toHaveTextContent('Manxue AI')

  view.unmount()
  client.clear()
  render(page)
  expect(
    await screen.findByRole('combobox', { name: 'Intelligence test source' })
  ).toHaveTextContent('Manxue AI')
  expect(screen.getByText('test-model')).toBeVisible()
  expect(
    screen.getByRole('combobox', { name: 'External test type' })
  ).toHaveTextContent('Creative test')
  expect(
    screen.getByRole('combobox', { name: 'Reasoning Effort' })
  ).toHaveTextContent('Low')
})

it('saves edited questions and scheduling settings before allowing a manual run', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          model: 'test-model',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
        },
      ],
      questions: [
        { name: 'Pelican', prompt: 'Generate a cycling pelican animation' },
      ],
    },
    catalog: { default: ['test-model'] },
    history: [],
  }
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data } })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const config = intelligenceConfigSchema.parse(body)
    data.config = {
      questions: config.questions,
      groups: config.groups.map((group) => ({
        group: group.group,
        models: group.models?.length
          ? group.models
          : group.model
            ? [group.model]
            : [],
        endpoint: group.endpoint,
        question_indexes: group.question_indexes,
        reasoning_effort: group.reasoning_effort,
        enabled: group.enabled,
        times: group.times,
      })),
    }
    return { data: { success: true, data: data.config } }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { task_id: 'queued' } } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettingsSection />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  const effort = await screen.findByRole('combobox', {
    name: 'Reasoning Effort',
  })
  const group = screen.getByRole('group', { name: 'default' })
  expect(group.parentElement).not.toHaveClass('@min-[70rem]:grid-cols-2')
  const effortField = effort.closest('[data-slot="field"]')
  expect(effortField?.parentElement).toHaveClass('@min-[28rem]:grid-cols-2')
  expect(effortField?.parentElement).toContainElement(
    within(group).getByRole('combobox', { name: 'Test questions' })
  )
  const endpoint = screen.getByRole('combobox', { name: 'API Endpoint' })
  const modelRow = endpoint.closest('[data-slot="field"]')?.parentElement
  expect(modelRow).toHaveClass(
    'grid-cols-1',
    '@min-[28rem]:grid-cols-2',
    '@min-[54rem]:grid-cols-3'
  )
  expect(modelRow).toContainElement(effort)
  expect(modelRow).toContainElement(
    within(group).getByRole('combobox', { name: 'Select models' })
  )
  expect(effort).toHaveTextContent('Low')
  expect(
    screen.queryByRole('switch', { name: 'Streaming output' })
  ).not.toBeInTheDocument()
  await user.click(effort)
  await user.click(await screen.findByRole('option', { name: 'High' }))
  await user.click(screen.getByRole('tab', { name: 'Question bank' }))
  await user.clear(await screen.findByLabelText('Prompt'))
  await user.type(
    screen.getByLabelText('Prompt'),
    'Generate a complete HTML animation'
  )
  await user.click(screen.getByRole('tab', { name: 'Settings' }))
  await user.click(screen.getByRole('combobox', { name: 'API Endpoint' }))
  await user.click(
    screen.getByRole('option', { name: 'OpenAI Responses API · /v1/responses' })
  )
  await user.click(
    screen.getByRole('switch', { name: 'Scheduled intelligence testing' })
  )
  expect(screen.getByRole('button', { name: 'Run all groups' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/status-monitor/intelligence',
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            endpoint: 'openai-response',
            reasoning_effort: 'high',
            enabled: true,
            times: ['09:00'],
          }),
        ],
        questions: [
          { name: 'Pelican', prompt: 'Generate a complete HTML animation' },
        ],
      })
    )
  )
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Run all groups' })).toBeEnabled()
  )
  expect(screen.getByRole('button', { name: 'Run this group' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Run all groups' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/status-monitor/intelligence/run',
      {}
    )
  )
  view.unmount()
  client.clear()
})

it.each([
  { order: ['vip', 'default', 'other'], expected: ['vip', 'default', 'other'] },
  { order: undefined, expected: ['default', 'other', 'vip'] },
])(
  'shows group options in server order with a legacy fallback ($order)',
  async ({ order, expected }) => {
    const data: IntelligenceMonitorData = {
      config: {
        groups: [
          {
            group: 'default',
            model: 'test-model',
            endpoint: 'openai',
            enabled: false,
            times: ['09:00'],
          },
        ],
        questions: [{ name: 'Pelican', prompt: 'Original prompt' }],
      },
      catalog: {
        default: ['test-model'],
        other: ['test-model'],
        vip: ['test-model'],
      },
      group_order: order,
      history: [],
    }
    const client = new QueryClient()
    const view = render(
      <QueryClientProvider client={client}>
        <SettingsPageProvider actionsContainer={null}>
          <IntelligenceSettings data={data} />
        </SettingsPageProvider>
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    try {
      const selector = screen.getByRole('combobox', { name: 'Model Group' })
      await user.click(selector)
      expect(
        screen.getAllByRole('option').map((option) => option.textContent)
      ).toEqual(expected)
      expect(screen.getByRole('option', { name: 'default' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      await user.click(screen.getByRole('option', { name: 'vip' }))
      expect(selector).toHaveTextContent('vip')
    } finally {
      view.unmount()
      client.clear()
    }
  }
)

it('separates settings from records and preserves unsaved edits across tabs', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          model: 'test-model',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
        },
      ],
      questions: [{ name: 'Pelican', prompt: 'Original prompt' }],
    },
    catalog: { default: ['test-model'] },
    history: [
      {
        task_id: 'run-1',
        status: 'succeeded',
        created_at: 1791613858,
        updated_at: 1791613858,
        group: 'default',
        model: 'test-model',
        endpoint: 'openai',
        error: '',
        result: { channels: [] },
      },
    ],
  }
  const client = new QueryClient()
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(
      screen.getByRole('tablist', { name: 'Intelligence testing' })
    ).toHaveClass('flex-wrap', 'group-data-horizontal/tabs:h-auto')
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveClass('h-8')
    }
    expect(
      screen.queryByRole('region', { name: 'Question bank' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Question bank' }))
    expect(screen.getByLabelText('Prompt')).toBeVisible()
    expect(screen.queryByText('run-1')).not.toBeInTheDocument()
    await user.clear(screen.getByLabelText('Prompt'))
    await user.type(screen.getByLabelText('Prompt'), 'Edited prompt')

    await user.click(
      screen.getByRole('tab', { name: 'Intelligence test history' })
    )
    expect(
      screen.getByRole('tab', { name: 'Intelligence test history' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('run-1')).toBeVisible()
    expect(screen.getByLabelText('Prompt')).not.toBeVisible()
    expect(screen.getByLabelText('Prompt').closest('form')).toHaveAttribute(
      'hidden'
    )
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Run all groups' })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Question bank' }))
    expect(screen.getByLabelText('Prompt')).toHaveValue('Edited prompt')
    expect(screen.getByLabelText('Prompt').closest('form')).not.toHaveAttribute(
      'hidden'
    )
    expect(screen.getByRole('button', { name: 'Save' })).toBeVisible()
    expect(screen.queryByText('run-1')).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('rejects an empty question or an out-of-range schedule without saving', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          model: 'test-model',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
        },
      ],
      questions: [{ name: 'Pelican', prompt: '' }],
    },
    catalog: { default: ['test-model'] },
    history: [],
  }
  const put = vi.spyOn(api, 'put')
  const client = new QueryClient()
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Complete each question'
  )
  expect(put).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Run all groups' })).toBeEnabled()
  view.unmount()
  client.clear()
})

it('shows results without configuration or execution controls on site status', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        config: {
          groups: [
            {
              group: 'default',
              model: 'test-model',
              endpoint: 'openai',
              enabled: false,
              times: ['09:00'],
            },
          ],
          questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
        },
        catalog: { default: ['test-model'] },
        history: [],
      },
    },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    expect(
      await screen.findByText('No intelligence test results yet')
    ).toBeVisible()
    expect(screen.queryByLabelText('Prompt')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Run all groups' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

async function renderLocalizedIntelligenceSettings() {
  const i18n = createInstance()
  await i18n.init({
    lng: 'zh',
    fallbackLng: 'en',
    resources: { en, zh },
    interpolation: { escapeValue: false },
  })
  const client = new QueryClient()
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          model: 'test-model',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
        },
      ],
      questions: [
        { name: 'Pelican riding a bicycle', prompt: 'Draw a pelican' },
        { name: 'Save', prompt: 'Custom question' },
      ],
    },
    catalog: { default: ['test-model'] },
    history: [],
  }
  const view = render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <IntelligenceSettings data={data} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  return { i18n, client, view, user: userEvent.setup() }
}

it('localizes the built-in question while preserving user edits across language changes', async () => {
  const { i18n, client, view, user } =
    await renderLocalizedIntelligenceSettings()
  try {
    await user.click(screen.getByRole('tab', { name: '题库' }))
    expect(screen.getByDisplayValue('鹈鹕骑自行车')).toBeVisible()
    expect(screen.getByDisplayValue('Save')).toBeVisible()

    await act(() => i18n.changeLanguage('en'))
    expect(screen.getByDisplayValue('Pelican riding a bicycle')).toBeVisible()
    const name = screen.getByDisplayValue('Pelican riding a bicycle')
    await user.clear(name)
    await user.type(name, 'My own question')
    await act(() => i18n.changeLanguage('zh'))
    expect(screen.getByDisplayValue('My own question')).toBeVisible()
    expect(screen.getByDisplayValue('Save')).toBeVisible()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('localizes the endpoint menu and keeps keyboard selection across language changes', async () => {
  const { i18n, client, view, user } =
    await renderLocalizedIntelligenceSettings()
  try {
    const endpoint = screen.getByRole('combobox', { name: 'API 端点' })
    expect(endpoint).toHaveTextContent('OpenAI 聊天补全')
    endpoint.focus()
    await user.keyboard('{Enter}')
    const responsesOption = await screen.findByRole('option', {
      name: 'OpenAI 响应接口 · /v1/responses',
    })
    expect(responsesOption).toBeVisible()
    expect(responsesOption.closest('[data-slot="select-content"]')).toHaveClass(
      'w-max',
      'max-w-(--available-width)'
    )
    expect(responsesOption).toHaveClass(
      '*:data-[slot=select-item-text]:whitespace-normal'
    )
    expect(endpoint.querySelector('[data-slot="select-value"]')).toHaveClass(
      'whitespace-normal',
      'line-clamp-none!'
    )
    expect(endpoint).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(endpoint).toHaveTextContent('OpenAI 响应接口')
    expect(endpoint).toHaveAttribute('aria-expanded', 'false')

    await act(() => i18n.changeLanguage('en'))
    expect(
      screen.getByRole('combobox', { name: 'API Endpoint' })
    ).toHaveTextContent('OpenAI Responses API')
  } finally {
    view.unmount()
    client.clear()
  }
})

it('preserves the selected reasoning effort when switching intelligence test sources', async () => {
  const { client, view, user } = await renderLocalizedIntelligenceSettings()
  try {
    const effort = screen.getByRole('combobox', { name: '推理强度' })
    expect(effort).toHaveTextContent('低')
    await user.click(effort)
    expect(await screen.findByRole('option', { name: '低' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await user.click(await screen.findByRole('option', { name: '高' }))
    const source = screen.getByRole('combobox', { name: '智商检测来源' })
    await user.click(source)
    await user.click(await screen.findByRole('option', { name: '满血.AI' }))
    expect(screen.getByRole('combobox', { name: '推理强度' })).toBe(effort)
    expect(effort).toHaveTextContent('高')
    await user.click(screen.getByRole('combobox', { name: '推理强度' }))
    await user.click(await screen.findByRole('option', { name: '中' }))
    await user.click(source)
    await user.click(await screen.findByRole('option', { name: '本机题库' }))
    expect(
      screen.getByRole('combobox', { name: '推理强度' })
    ).toHaveTextContent('中')
  } finally {
    view.unmount()
    client.clear()
  }
})

it('saves the local fallback switch independently for each external group', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
      groups: ['default', 'vip'].map((group) => ({
        group,
        models: ['model-a'],
        endpoint: 'openai',
        mode: 'external',
        enabled: false,
        times: [],
      })),
    },
    catalog: { default: ['model-a'], vip: ['model-a'] },
    history: [],
  }
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, config) => ({
    data: { success: true, data: config },
  }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const actions = document.createElement('div')
  document.body.append(actions)
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    const switches = screen.getAllByRole('switch', {
      name: 'Fall back to local question bank on failure',
    })
    expect(switches[0]).not.toBeChecked()
    expect(switches[1]).not.toBeChecked()
    await user.click(switches[0])
    expect(switches[0]).toBeChecked()
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint' })[0]
    ).toBeEnabled()
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint' })[1]
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(
        '/api/status-monitor/intelligence',
        expect.objectContaining({
          groups: [
            expect.objectContaining({ local_fallback: true }),
            expect.objectContaining({ local_fallback: false }),
          ],
        })
      )
    )
    await waitFor(() =>
      expect(
        screen.getAllByRole('switch', {
          name: 'Fall back to local question bank on failure',
        })[0]
      ).toBeEnabled()
    )
    await user.click(
      screen.getAllByRole('switch', {
        name: 'Fall back to local question bank on failure',
      })[0]
    )
    expect(
      screen.getAllByRole('switch', {
        name: 'Fall back to local question bank on failure',
      })[0]
    ).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(
        '/api/status-monitor/intelligence',
        expect.objectContaining({
          groups: [
            expect.objectContaining({ local_fallback: false }),
            expect.objectContaining({ local_fallback: false }),
          ],
        })
      )
    )
  } finally {
    view.unmount()
    client.clear()
    actions.remove()
  }
})

it('saves independent daily times for multiple groups and allows more runs while another task is active', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
      groups: [
        {
          group: 'default',
          model: 'model-a',
          endpoint: 'openai',
          enabled: true,
          times: ['09:00', '15:00', '21:00'],
        },
        {
          group: 'vip',
          model: 'model-b',
          endpoint: 'openai-response',
          enabled: false,
          times: ['00:00'],
        },
      ],
    },
    catalog: {
      default: ['model-a', 'model-a-extended'],
      vip: ['model-b'],
      other: ['model-c'],
    },
    history: [
      {
        task_id: 'active-run',
        status: 'running',
        created_at: 1791613858,
        updated_at: 1791613858,
        group: 'default',
        model: 'model-a',
        endpoint: 'openai',
        error: '',
      },
    ],
  }
  const client = new QueryClient()
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, config) => ({
    data: { success: true, data: config },
  }))
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { task_id: 'queued' } } })
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint' })
    ).toHaveLength(2)
    await user.click(
      screen.getAllByRole('button', { name: 'Run this group' })[1]
    )
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/status-monitor/intelligence/run',
        { group: 'vip' }
      )
    )
    expect(screen.getByRole('button', { name: 'Run all groups' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Run all groups' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/status-monitor/intelligence/run',
        {}
      )
    )
    const models = within(
      screen.getByRole('group', { name: 'default' })
    ).getByRole('combobox', { name: 'Select models' })
    await user.click(models)
    await user.click(
      await screen.findByRole('option', { name: 'model-a-extended' })
    )
    await user.keyboard('{Escape}')
    const modelControl = models.closest<HTMLElement>(
      '[data-slot="combobox-chips"]'
    )
    expect(modelControl).not.toBeNull()
    if (!modelControl) throw new Error('Expected the model selection control')
    expect(modelControl).toHaveClass('h-8', 'flex-nowrap')
    expect(within(modelControl).getByText('model-a')).toBeVisible()
    expect(within(modelControl).getByText('+1 more')).toBeVisible()
    await user.click(models)
    expect(
      await screen.findByRole('option', { name: 'model-a-extended' })
    ).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Escape}')
    await user.click(
      screen.getAllByRole('switch', {
        name: 'Scheduled intelligence testing',
      })[1]
    )
    await user.click(screen.getAllByRole('button', { name: 'Add time' })[1])
    expect(
      screen.getByRole('button', { name: 'Run all groups' })
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/status-monitor/intelligence',
        expect.objectContaining({
          groups: [
            expect.objectContaining({
              group: 'default',
              models: ['model-a', 'model-a-extended'],
              times: ['09:00', '15:00', '21:00'],
              enabled: true,
            }),
            expect.objectContaining({
              group: 'vip',
              models: ['model-b'],
              times: ['00:00', '09:00'],
              enabled: true,
            }),
          ],
        })
      )
    )
    await user.click(screen.getByRole('button', { name: 'Add test group' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Reasoning Effort' })[2]
    ).toHaveTextContent('Low')
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint' })
    ).toHaveLength(3)
    await user.click(screen.getAllByRole('button', { name: 'Remove group' })[2])
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint', hidden: true })
    ).toHaveLength(3)
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Remove',
      })
    )
    expect(
      screen.getAllByRole('combobox', { name: 'API Endpoint' })
    ).toHaveLength(2)
    await user.click(
      screen.getAllByRole('combobox', { name: 'Model Group' })[0]
    )
    await user.click(await screen.findByRole('option', { name: 'other' }))
    const group = screen.getByRole('group', { name: 'other' })
    expect(within(group).queryByText('model-a')).not.toBeInTheDocument()
    expect(
      within(group).queryByText('model-a-extended')
    ).not.toBeInTheDocument()
    put.mockClear()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(
      await screen.findByText(
        'Select between 1 and 50 models for intelligence testing'
      )
    ).toBeVisible()
    expect(put).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    client.clear()
  }
})

it.each([[], [-1], [0, 0], [2], [0.5]].map((indexes) => ({ indexes })))(
  'rejects invalid question selections $indexes before saving',
  ({ indexes }) => {
    const result = intelligenceConfigSchema.safeParse({
      groups: [
        {
          group: 'default',
          model: 'model',
          endpoint: 'openai',
          enabled: false,
          times: [],
          question_indexes: indexes,
        },
      ],
      questions: [
        { name: 'First', prompt: 'First prompt' },
        { name: 'Second', prompt: 'Second prompt' },
      ],
    })
    expect(result.success).toBe(false)
  }
)

it('saves independent question selections and preserves their identity when an earlier question is removed', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          model: 'model-a',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
        },
        {
          group: 'vip',
          model: 'model-b',
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
          question_indexes: [2],
        },
      ],
      questions: [
        { name: 'First', prompt: 'First prompt' },
        { name: 'Second', prompt: 'Second prompt' },
        { name: 'Third', prompt: 'Third prompt' },
      ],
    },
    catalog: { default: ['model-a'], vip: ['model-b'] },
    history: [],
  }
  const client = new QueryClient()
  const actions = document.createElement('div')
  actions.dataset.testActions = ''
  document.body.append(actions)
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, config) => ({
    data: { success: true, data: config },
  }))
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    const first = screen.getByRole('group', { name: 'default' })
    const second = screen.getByRole('group', { name: 'vip' })
    expect(within(first).getByTitle('default')).toBeVisible()
    const firstQuestions = within(first).getByRole('combobox', {
      name: 'Test questions',
    })
    await user.click(
      within(second).getByRole('combobox', { name: 'Test questions' })
    )
    expect(
      await screen.findByRole('option', { name: 'First' })
    ).toHaveAttribute('aria-selected', 'false')
    await user.keyboard('{Escape}')
    await user.click(firstQuestions)
    const firstQuestion = await screen.findByRole('option', { name: 'First' })
    expect(firstQuestion).toHaveAttribute('aria-selected', 'true')
    await user.click(firstQuestion)
    await user.click(await screen.findByRole('option', { name: 'Third' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(
        '/api/status-monitor/intelligence',
        expect.objectContaining({
          groups: [
            expect.objectContaining({ question_indexes: [1] }),
            expect.objectContaining({ question_indexes: [2] }),
          ],
        })
      )
    )
    await user.click(screen.getByRole('tab', { name: 'Question bank' }))
    const third = screen.getByRole('group', { name: 'Question 3' })
    expect(third.parentElement).toHaveClass(
      'grid-cols-1',
      '@min-[54rem]:grid-cols-2'
    )
    expect(within(third).getByLabelText('Question name')).toHaveValue('Third')
    await user.click(
      screen.getAllByRole('button', { name: 'Remove question' })[0]
    )
    expect(
      within(screen.getByRole('alertdialog')).getByText('First')
    ).toBeVisible()
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    )
    expect(screen.getAllByLabelText('Question name')).toHaveLength(3)
    await user.click(
      screen.getAllByRole('button', { name: 'Remove question' })[0]
    )
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Remove',
      })
    )
    expect(third).toHaveAccessibleName('Question 2')
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    await user.click(
      within(screen.getByRole('group', { name: 'default' })).getByRole(
        'combobox',
        { name: 'Test questions' }
      )
    )
    expect(
      await screen.findByRole('option', { name: 'Second' })
    ).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Escape}')
    await user.click(
      within(screen.getByRole('group', { name: 'vip' })).getByRole('combobox', {
        name: 'Test questions',
      })
    )
    expect(
      await screen.findByRole('option', { name: 'Third' })
    ).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(put).toHaveBeenLastCalledWith(
        '/api/status-monitor/intelligence',
        expect.objectContaining({
          groups: [
            expect.objectContaining({ question_indexes: [0] }),
            expect.objectContaining({ question_indexes: [1] }),
          ],
        })
      )
    )
    put.mockClear()
    await user.click(screen.getByRole('tab', { name: 'Question bank' }))
    await user.click(
      screen.getAllByRole('button', { name: 'Remove question' })[0]
    )
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Remove',
      })
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(
      await screen.findByText(
        'Select at least one valid, unique question for each group'
      )
    ).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(put).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('keeps daily times compact and keyboard editable with the question bank in a separate tab', async () => {
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceSettings
        data={{
          config: {
            groups: [
              {
                group: 'default',
                model: 'model-a',
                endpoint: 'openai',
                enabled: true,
                times: ['09:00', '15:00', '21:00'],
              },
            ],
            questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
          },
          catalog: { default: ['model-a'] },
          history: [],
        }}
      />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    const groupRegion = screen.getByRole('region', { name: 'Test groups' })
    expect(
      screen.queryByRole('region', { name: 'Question bank' })
    ).not.toBeInTheDocument()
    expect(groupRegion.querySelector('[data-slot=card]')).toHaveAttribute(
      'data-card-hover',
      'false'
    )
    expect(
      within(groupRegion).queryByLabelText('Prompt')
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Question bank' }))
    expect(screen.getByRole('region', { name: 'Question bank' })).toBeVisible()
    expect(screen.getByLabelText('Prompt')).toBeVisible()
    const prompt = screen.getByLabelText('Prompt')
    await user.clear(prompt)
    await user.type(prompt, '画图')
    expect(prompt).toHaveAccessibleDescription(/6 \/ 8,000 bytes/)
    expect(groupRegion).not.toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Settings' }))
    const firstGroup = within(groupRegion).getByRole('group', {
      name: 'default',
    })
    const secondTime = within(firstGroup).getByLabelText('Execution time 2')
    expect(within(firstGroup).getByText('Pelican')).toBeVisible()
    expect(
      within(firstGroup).queryByRole('button', { name: 'Move default up' })
    ).not.toBeInTheDocument()
    const header = firstGroup.querySelector<HTMLElement>(
      '[data-slot=card-header]'
    )
    expect(header).toContainElement(
      within(firstGroup).getByRole('button', { name: 'Run this group' })
    )
    expect(secondTime.parentElement?.parentElement).toHaveClass('flex-wrap')
    const removeTime = within(firstGroup).getAllByRole('button', {
      name: 'Remove time',
    })[1]
    removeTime.focus()
    await user.keyboard('{Enter}')
    expect(within(firstGroup).getByLabelText('Execution time 2')).toHaveValue(
      '21:00'
    )
    await user.click(
      within(firstGroup).getByRole('button', { name: 'Collapse' })
    )
    expect(within(firstGroup).getByText('09:00, 21:00')).toBeVisible()
    await user.click(within(firstGroup).getByRole('button', { name: 'Expand' }))
    expect(
      within(firstGroup).queryByDisplayValue('15:00')
    ).not.toBeInTheDocument()
    const schedule = within(firstGroup).getByRole('switch', {
      name: 'Scheduled intelligence testing',
    })
    await user.click(schedule)
    expect(
      within(firstGroup).queryByLabelText('Execution time 1')
    ).not.toBeInTheDocument()
    await user.click(schedule)
    expect(within(firstGroup).getByLabelText('Execution time 1')).toHaveValue(
      '09:00'
    )
    expect(within(firstGroup).getByLabelText('Execution time 2')).toHaveValue(
      '21:00'
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

it('keeps history cards stationary when the pointer enters a result', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        history: [
          {
            task_id: 'hover-result',
            status: 'failed',
            created_at: 1791613858,
            updated_at: 1791613978,
            group: 'default',
            model: 'test-model',
            endpoint: 'openai-response',
            error: 'Intelligence test request failed',
            result: { channels: [] },
          },
        ],
      },
    },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const title = await screen.findByLabelText('Model: test-model')
    expect(title.closest('[data-slot=card]')).toHaveAttribute(
      'data-card-hover',
      'false'
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

it('shows only compact result metadata and previews without channel IDs, record headings or rule checks', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const channels = ['test-model', 'second-model'].map((model) => ({
    group: 'default',
    model,
    channel_id: 1,
    question_index: 0,
    question_name: 'Pelican',
    latency_ms: 100,
    error: '',
  }))
  const task = {
    task_id: 'inline-result',
    status: 'succeeded',
    created_at: 1791613858,
    group: '',
    model: '',
    endpoint: '',
    groups: channels,
    result: { channels },
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/inline-result')
        ? {
            ...task,
            result: {
              channels: channels.map((channel) => ({
                ...channel,
                html: animation.replace(
                  '<body>',
                  `<body><h1>${channel.model}</h1>`
                ),
              })),
            },
          }
        : { history: [task] },
    },
  }))
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const frames = await screen.findAllByTitle('Generated animation preview')
    expect(frames).toHaveLength(2)
    expect(screen.getByRole('tab', { name: 'default' })).toBeVisible()
    expect(screen.getAllByLabelText('Group: default')).toHaveLength(2)
    for (const channel of channels) {
      const label = screen.getByLabelText(`Model: ${channel.model}`)
      expect(label).toHaveTextContent(channel.model)
      expect(label).toHaveAttribute('title', channel.model)
      expect(label).toHaveClass('font-mono')
      const card = label.closest('[data-slot=card]') as HTMLElement
      expect(within(card).getByLabelText('Group: default')).toBeVisible()
      const frame = within(card).getByTitle('Generated animation preview')
      expect(frame).toBeVisible()
      expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
      expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
      expect(frame.getAttribute('srcdoc')).toContain(
        `<h1>${channel.model}</h1>`
      )
      expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'")
    }
    expect(
      get.mock.calls.filter(([url]) => url.endsWith('/inline-result'))
    ).toHaveLength(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Preview and checks' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('tab', { name: 'HTML source' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy to clipboard' })
    ).not.toBeInTheDocument()
    expect(view.container.querySelector('pre')).toBeNull()
    expect(screen.queryByText('✓ Inline SVG')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Rule checks/ })
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/Channel #/)).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Intelligence test history' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('Showing the latest 20 runs.')
    ).not.toBeInTheDocument()
    const timestamps = view.container.querySelectorAll('time[datetime]')
    expect(timestamps).toHaveLength(2)
    expect(timestamps[0]).toHaveAttribute('title')
    const cards = frames.map((frame) => frame.closest('[data-slot=card]'))
    expect(timestamps[0].closest('[data-slot=card-header]')).toHaveTextContent(
      'second-model'
    )
    expect(
      cards[0]?.querySelector('[data-slot=intelligence-card-content]')
    ).toHaveClass('aspect-[4/3]')
    expect(cards[0]).not.toBe(cards[1])
    for (const card of cards) {
      expect(card).toHaveClass('border', 'ring-0')
    }
    expect(cards[0]?.parentElement).toHaveClass(
      'grid-cols-1',
      '@min-[36rem]:grid-cols-2',
      '@min-[60rem]:grid-cols-3',
      '@min-[80rem]:grid-cols-4'
    )
    expect(screen.getByRole('tabpanel')).toHaveClass(
      'overflow-x-hidden',
      'overflow-y-auto'
    )
    expect(
      cards[0]?.querySelector('[data-slot=card-header] > div')
    ).toHaveClass('items-center', 'justify-between', 'gap-2')
    const enlargeButton = screen.getAllByRole('button', {
      name: 'Enlarge preview',
    })[0]
    await userEvent.click(enlargeButton)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAccessibleDescription(
      'default · second-model · Pelican'
    )
    await waitFor(() =>
      expect(
        within(dialog).getByText('Generated animation preview')
      ).toHaveFocus()
    )
    const enlarged = within(dialog).getByTitle('Generated animation preview')
    expect(enlarged).toHaveAttribute('sandbox', 'allow-scripts')
    expect(enlarged.getAttribute('srcdoc')).toContain("connect-src 'none'")
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(enlargeButton).toHaveFocus()
    expect(frames[0].closest('[data-preview-viewport]')).toHaveClass(
      'aspect-[4/3]',
      'overflow-hidden'
    )
  } finally {
    view.unmount()
    client.clear()
  }
})

it('shows admin request IDs and confirms deletion while protecting active runs', async () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const remove = vi
    .spyOn(api, 'delete')
    .mockResolvedValue({ data: { success: true } })
  const task: IntelligenceTask = {
    task_id: 'run-1',
    status: 'succeeded',
    created_at: 1791613858,
    updated_at: 1791613858,
    group: 'vip',
    model: 'test-model',
    endpoint: 'openai',
    error: '',
    result: {
      channels: [
        {
          channel_id: 108,
          question_index: 0,
          question_name: 'Pelican',
          latency_ms: 100,
          error: '',
          request_id: 'request-123',
          upstream_request_id: 'upstream-456',
        },
      ],
    },
  }
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceHistory
        history={[
          task,
          {
            ...task,
            task_id: 'running-task',
            status: 'running',
            result: {
              channels: [
                {
                  channel_id: 108,
                  question_index: 0,
                  question_name: 'Pelican',
                  latency_ms: 100,
                  error: '',
                  request_id: undefined,
                  upstream_request_id: undefined,
                },
              ],
            },
          },
        ]}
      />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    expect(screen.getByText('request-123')).toBeVisible()
    expect(screen.getByText('upstream-456')).toBeVisible()
    expect(screen.getByText('Not recorded')).toBeVisible()
    const collapse = screen.getAllByRole('button', { name: 'Collapse' })[0]
    collapse.focus()
    await user.keyboard('{Enter}')
    expect(collapse).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getAllByRole('list', { name: 'Test requests' })).toHaveLength(
      1
    )
    expect(screen.getByText('run-1')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(
      screen.queryByRole('list', { name: 'Test requests' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('request-123')).toBeVisible()
    for (const requests of screen.getAllByRole('list', {
      name: 'Test requests',
    })) {
      expect(requests).not.toHaveClass('@min-[44rem]/history:grid-cols-2')
    }
    expect(screen.getAllByRole('button', { name: 'Delete' })[1]).toBeDisabled()
    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0])
    let dialog = await screen.findByRole('alertdialog')
    expect(remove).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(remove).not.toHaveBeenCalled()
    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0])
    dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(remove).toHaveBeenCalledWith(
        '/api/status-monitor/intelligence/results/run-1'
      )
    )
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ['status-monitor', 'intelligence'],
    })
  } finally {
    view.unmount()
    client.clear()
  }
})

it('keeps history requests in responsive groups and long identifiers copyable', async () => {
  const client = new QueryClient()
  const user = userEvent.setup()
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText')
  const requestId = 'request-with-a-long-unbroken-identifier-'.repeat(6)
  const model = 'model-with-a-long-unbroken-name-'.repeat(5)
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceHistory
        history={[
          {
            task_id: 'history-layout-run',
            status: 'succeeded',
            created_at: 1791613858,
            updated_at: 1791613858,
            group: 'default',
            model,
            endpoint: 'openai',
            error: '',
            result: {
              channels: [
                {
                  channel_id: 108,
                  question_index: 0,
                  question_name: 'Pelican',
                  latency_ms: 116740,
                  request_id: requestId,
                  error: '',
                },
                {
                  channel_id: 177,
                  question_index: 1,
                  question_name: 'Clock',
                  latency_ms: 128380,
                  error: 'Upstream request failed',
                },
              ],
            },
          },
        ]}
      />
    </QueryClientProvider>
  )
  try {
    const requests = screen.getByRole('list', { name: 'Test requests' })
    const runHeader = requests
      .closest('[data-slot=card]')
      ?.querySelector('[data-slot=card-header]')
    expect(runHeader?.firstElementChild).toHaveClass('w-full', 'min-w-0')
    expect(requests).toHaveClass(
      'grid-cols-1',
      '@min-[44rem]/history:grid-cols-2'
    )
    expect(requests).not.toHaveClass('@min-[76rem]/history:grid-cols-3')
    expect(within(requests).getAllByRole('listitem')).toHaveLength(2)
    expect(within(requests).getByText('Pelican')).toBeVisible()
    expect(within(requests).getByText('Clock')).toBeVisible()
    expect(within(requests).getByText('Upstream request failed')).toBeVisible()
    for (const name of within(requests).getAllByText(model)) {
      expect(name).toHaveClass('break-all')
    }
    expect(within(requests).getByText(requestId)).toHaveClass('truncate')
    await user.click(
      within(requests).getByRole('button', { name: 'Request ID' })
    )
    expect(clipboard).toHaveBeenCalledWith(requestId)
    await user.click(screen.getByRole('button', { name: 'Detail' }))
    expect(
      await screen.findByRole('dialog', { name: 'Intelligence test details' })
    ).toBeVisible()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('shows an empty history state without a table or run actions', () => {
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceHistory history={[]} />
    </QueryClientProvider>
  )
  try {
    expect(screen.getByText('No intelligence test results yet')).toBeVisible()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Delete' })
    ).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('separates running models and displays their own progress independently', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const groups = ['fast-model', 'slow-model'].map((model) => ({
    group: 'default',
    model,
    endpoint: 'openai',
  }))
  const task: IntelligenceTask = {
    task_id: 'two-models',
    status: 'running',
    created_at: 1791613858,
    updated_at: 1791613858,
    group: '',
    model: '',
    endpoint: '',
    error: '',
    groups,
    state: {
      processed: 1,
      total: 3,
      progress: 33,
      models: [
        {
          group: 'default',
          model: 'fast-model',
          total: 1,
          processed: 1,
          failed: 0,
        },
        {
          group: 'default',
          model: 'slow-model',
          total: 2,
          processed: 0,
          failed: 0,
        },
      ],
    },
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { history: [task] } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const fast = (await screen.findByLabelText('Model: fast-model')).closest(
      '[data-slot=card]'
    ) as HTMLElement
    const slow = screen
      .getByLabelText('Model: slow-model')
      .closest('[data-slot=card]') as HTMLElement
    expect(fast).not.toBe(slow)
    expect(
      within(fast).getByText('Completed', { selector: '[data-slot=badge]' })
    ).toBeVisible()
    expect(within(fast).getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '100'
    )
    expect(
      within(slow).getByText('Running', { selector: '[data-slot=badge]' })
    ).toBeVisible()
    expect(within(slow).getByRole('progressbar')).not.toHaveAttribute(
      'aria-valuenow'
    )
    expect(within(slow).getByText('0 / 2')).toBeVisible()
    const models = task.state?.models ?? []
    act(() =>
      client.setQueryData(['status-monitor', 'intelligence', 'results'], {
        history: [
          {
            ...task,
            state: {
              ...task.state,
              models: [models[0], { ...models[1], processed: 1 }],
            },
          },
        ],
      })
    )
    await waitFor(() =>
      expect(within(slow).getByRole('progressbar')).toHaveAttribute(
        'aria-valuenow',
        '50'
      )
    )
    expect(within(fast).getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '100'
    )
    // Legacy batch percentages cannot be attributed to individual models.
    act(() =>
      client.setQueryData(['status-monitor', 'intelligence', 'results'], {
        history: [{ ...task, state: { processed: 1, total: 3, progress: 33 } }],
      })
    )
    await waitFor(() => {
      for (const progress of screen.getAllByRole('progressbar')) {
        expect(progress).not.toHaveAttribute('aria-valuenow')
      }
    })
  } finally {
    view.unmount()
    client.clear()
  }
})

it('shows finished model previews while another model runs and fetches its result when it finishes', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const channels = ['fast-model', 'slow-model'].map((model) => ({
    group: 'default',
    model,
    endpoint: 'openai-response',
    channel_id: 1,
    question_index: 0,
    question_name: 'Pelican',
    latency_ms: 100,
    error: '',
    html: animation.replace('<body>', `<body><h1>${model}</h1>`),
  }))
  let task: IntelligenceTask = {
    task_id: 'partial-results',
    status: 'running',
    created_at: 1791613858,
    updated_at: 1791613858,
    group: '',
    model: '',
    endpoint: '',
    error: '',
    groups: channels,
    state: {
      processed: 1,
      total: 2,
      progress: 50,
      models: channels.map((row, index) => ({
        group: row.group,
        model: row.model,
        total: 1,
        processed: index === 0 ? 1 : 0,
        failed: 0,
      })),
    },
    result: { channels: [channels[0]] },
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/partial-results') ? task : { history: [task] },
    },
  }))
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const preview = await screen.findByTitle('Generated animation preview')
    expect(preview.getAttribute('srcdoc')).toContain('<h1>fast-model</h1>')
    const slow = screen
      .getByLabelText('Model: slow-model')
      .closest('[data-slot=card]') as HTMLElement
    expect(
      within(slow).getByText('Running', { selector: '[data-slot=badge]' })
    ).toBeVisible()
    expect(within(slow).getByRole('progressbar')).not.toHaveAttribute(
      'aria-valuenow'
    )
    task = {
      ...task,
      status: 'succeeded',
      result: { channels },
      state: {
        total: 2,
        processed: 2,
        progress: 100,
        models: task.state?.models?.map((row) => ({ ...row, processed: 1 })),
      },
    }
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ['status-monitor', 'intelligence', 'results'],
      })
    })
    await waitFor(() => {
      const previews = screen.getAllByTitle('Generated animation preview')
      expect(previews).toHaveLength(2)
      expect(previews[1].getAttribute('srcdoc')).toContain(
        '<h1>slow-model</h1>'
      )
    })
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Intelligence test returned no output')
    ).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('filters results and pending models by group with keyboard tabs and falls back after a group disappears', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const groups = ['default', 'vip', 'all'].map((group) => ({
    group,
    model: 'shared-model',
    endpoint: 'openai-response',
  }))
  const task: IntelligenceTask = {
    task_id: 'group-tabs',
    status: 'running',
    created_at: 1791613858,
    updated_at: 1791613858,
    group: '',
    model: '',
    endpoint: '',
    error: '',
    groups,
    state: {
      processed: 1,
      total: 3,
      progress: 33,
      models: groups.map((group, index) => ({
        ...group,
        total: 1,
        processed: index === 0 ? 1 : 0,
        failed: 0,
      })),
    },
    result: {
      channels: [
        {
          ...groups[0],
          channel_id: 1,
          question_index: 0,
          question_name: 'Pelican',
          latency_ms: 100,
          error: 'Example upstream error',
        },
      ],
    },
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { history: [task] } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const all = await screen.findByRole('tab', { name: 'All' })
    expect(all).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByLabelText('Model: shared-model')).toHaveLength(3)
    for (const group of groups) {
      const label = screen.getByLabelText(`Group: ${group.group}`)
      expect(label).toBeVisible()
      expect(label).toHaveTextContent(group.group)
      const card = label.closest('[data-slot=card]') as HTMLElement
      expect(within(card).getByLabelText('Model: shared-model')).toBeVisible()
      if (group.group === 'default') {
        expect(within(card).getByRole('alert')).toHaveTextContent(
          'Example upstream error'
        )
      } else {
        expect(
          within(card).getByRole('progressbar', {
            name: `Progress: ${group.group} · shared-model`,
          })
        ).toBeVisible()
      }
    }
    expect(screen.getByRole('tablist', { name: 'Group' })).toHaveClass(
      'overflow-x-auto',
      'flex-nowrap',
      'min-w-0'
    )
    await user.click(screen.getByRole('tab', { name: 'default' }))
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('default')
    expect(screen.getAllByLabelText('Model: shared-model')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Example upstream error'
    )
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    await user.keyboard('{ArrowRight}{Enter}')
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'vip' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
    )
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('vip')
    expect(
      screen.getByRole('progressbar', { name: 'Progress: vip · shared-model' })
    ).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Group: vip')).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'all' }))
    expect(screen.getAllByLabelText('Model: shared-model')).toHaveLength(1)
    expect(
      screen.getByRole('progressbar', { name: 'Progress: all · shared-model' })
    ).toBeVisible()
    act(() =>
      client.setQueryData(['status-monitor', 'intelligence', 'results'], {
        history: [{ ...task, groups: [groups[0]] }],
      })
    )
    await waitFor(() => expect(all).toHaveAttribute('aria-selected', 'true'))
    expect(screen.queryByRole('tab', { name: 'all' })).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeVisible()
    act(() =>
      client.setQueryData(['status-monitor', 'intelligence', 'results'], {
        history: [],
      })
    )
    expect(
      await screen.findByText('No intelligence test results yet')
    ).toBeVisible()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it('uses legacy task groups and discovers groups stored only on historical results', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const task: IntelligenceTask = {
    task_id: 'legacy-groups',
    status: 'failed',
    created_at: 1791613858,
    updated_at: 1791613858,
    group: 'legacy',
    model: 'legacy-model',
    endpoint: '',
    error: '',
    result: {
      channels: [
        {
          channel_id: 1,
          question_index: 0,
          question_name: 'Pelican',
          latency_ms: 100,
          error: 'Legacy failure',
        },
        {
          group: 'archived',
          model: 'archived-model',
          channel_id: 2,
          question_index: 0,
          question_name: 'Pelican',
          latency_ms: 100,
          error: 'Archived failure',
        },
      ],
    },
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { history: [task] } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceMonitor />
    </QueryClientProvider>
  )
  try {
    const legacyGroup = await screen.findByLabelText('Group: legacy')
    expect(
      within(
        legacyGroup.closest('[data-slot=card]') as HTMLElement
      ).getByLabelText('Model: legacy-model')
    ).toBeVisible()
    const archivedGroup = screen.getByLabelText('Group: archived')
    expect(
      within(
        archivedGroup.closest('[data-slot=card]') as HTMLElement
      ).getByLabelText('Model: archived-model')
    ).toBeVisible()
    await user.click(await screen.findByRole('tab', { name: 'legacy' }))
    expect(screen.getByLabelText('Model: legacy-model')).toBeVisible()
    expect(
      screen.queryByLabelText('Model: archived-model')
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'archived' }))
    expect(screen.getByLabelText('Model: archived-model')).toBeVisible()
    expect(
      screen.queryByLabelText('Model: legacy-model')
    ).not.toBeInTheDocument()
  } finally {
    view.unmount()
    client.clear()
  }
})

it.each([
  { group: '', label: 'Ungrouped' },
  {
    group: 'codex-pro-with-a-very-long-group-name-for-premium-model-testing',
    label: 'codex-pro-with-a-very-long-group-name-for-premium-model-testing',
  },
])(
  'identifies group "$label" on pending cards without overflowing the card',
  async ({ group, label }) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const task: IntelligenceTask = {
      task_id: 'group-label',
      status: 'pending',
      created_at: 1791613858,
      updated_at: 1791613858,
      group,
      model: 'test-model',
      endpoint: 'openai-response',
      error: '',
    }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { history: [task] } },
    })
    const view = render(
      <QueryClientProvider client={client}>
        <IntelligenceMonitor />
      </QueryClientProvider>
    )
    try {
      const badge = await screen.findByLabelText(`Group: ${label}`)
      expect(badge).toBeVisible()
      expect(badge).toHaveAttribute('title', label)
      expect(badge).toHaveClass('max-w-full', 'min-w-0')
      expect(within(badge).getByText(label)).toHaveClass('truncate')
      const card = badge.closest('[data-slot=card]') as HTMLElement
      expect(within(card).getByLabelText('Model: test-model')).toBeVisible()
      expect(
        within(card).getByText('Pending', { selector: '[data-slot=badge]' })
      ).toBeVisible()
    } finally {
      view.unmount()
      client.clear()
    }
  }
)

it('loads previews only in view and retains the same paused document when leaving and returning', async () => {
  let intersect: (visible: boolean) => void = () => undefined
  const disconnect = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = (visible) =>
          callback(
            [{ isIntersecting: visible } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver
          )
      }
      observe() {}
      disconnect = disconnect
    }
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'visibility',
        status: 'succeeded',
        result: {
          channels: [
            {
              channel_id: 1,
              question_index: 0,
              html: animation,
            },
          ],
        },
      },
    },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligencePreview
        taskId='visibility'
        channelId={1}
        questionIndex={0}
      />
    </QueryClientProvider>
  )
  try {
    expect(get).not.toHaveBeenCalled()
    expect(
      screen.queryByTitle('Generated animation preview')
    ).not.toBeInTheDocument()
    act(() => intersect(true))
    expect(get).not.toHaveBeenCalled()
    act(() => intersect(false))
    expect(get).not.toHaveBeenCalled()
    act(() => intersect(true))
    const frame = await screen.findByTitle('Generated animation preview')
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'")
    const sendPlayback = vi.spyOn(
      (frame as HTMLIFrameElement).contentWindow as Window,
      'postMessage'
    )
    const parse = vi.spyOn(DOMParser.prototype, 'parseFromString')
    act(() => intersect(false))
    expect(screen.getByTitle('Generated animation preview')).toBe(frame)
    expect(sendPlayback).toHaveBeenLastCalledWith(
      { type: 'new-api:intelligence-playback', active: false },
      '*'
    )
    expect(view.container.firstElementChild).toHaveClass('aspect-[6/5]')
    act(() => intersect(true))
    expect(await screen.findByTitle('Generated animation preview')).toBe(frame)
    await waitFor(() =>
      expect(sendPlayback).toHaveBeenLastCalledWith(
        { type: 'new-api:intelligence-playback', active: true },
        '*'
      )
    )
    expect(get).toHaveBeenCalledTimes(1)
    expect(parse).not.toHaveBeenCalled()
    await userEvent.click(
      screen.getByRole('button', { name: 'Enlarge preview' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(document.querySelectorAll('iframe')).toHaveLength(2)
    expect(
      within(dialog).getByTitle('Generated animation preview')
    ).toBeVisible()
    act(() => intersect(false))
    expect(
      within(dialog).getByTitle('Generated animation preview')
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
  } finally {
    view.unmount()
    client.clear()
    vi.unstubAllGlobals()
  }
  expect(disconnect).toHaveBeenCalled()
})

it('keeps hidden-page documents mounted and resumes the same enlarged preview', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'background',
        status: 'succeeded',
        result: {
          channels: [
            {
              channel_id: 1,
              question_index: 0,
              html: animation,
            },
          ],
        },
      },
    },
  })
  focusManager.setFocused(false)
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligencePreview
        taskId='background'
        channelId={1}
        questionIndex={0}
      />
    </QueryClientProvider>
  )
  try {
    expect(get).not.toHaveBeenCalled()
    act(() => focusManager.setFocused(true))
    await screen.findByTitle('Generated animation preview')
    await userEvent.click(
      screen.getByRole('button', { name: 'Enlarge preview' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByTitle('Generated animation preview')
    ).toBeVisible()
    const enlarged = within(dialog).getByTitle('Generated animation preview')
    act(() => focusManager.setFocused(false))
    expect(document.querySelectorAll('iframe')).toHaveLength(2)
    expect(dialog).toBeInTheDocument()
    act(() => focusManager.setFocused(true))
    expect(
      await within(dialog).findByTitle('Generated animation preview')
    ).toBe(enlarged)
    expect(document.querySelectorAll('iframe')).toHaveLength(2)
    expect(get).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(
      await screen.findByTitle('Generated animation preview')
    ).toBeVisible()
    act(() => focusManager.setFocused(false))
    expect(document.querySelectorAll('iframe')).toHaveLength(1)
  } finally {
    view.unmount()
    client.clear()
    focusManager.setFocused(undefined)
  }
})

it('stops downloading completed previews while a batch runs and fetches newly completed models', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const channels = ['fast', 'slow'].map((model) => ({
    channel_id: 1,
    question_index: 0,
    model,
    html: animation.replace('<body>', `<body><h1>${model}</h1>`),
  }))
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          task_id: 'cached-batch',
          status: 'running',
          result: { channels: [channels[0]] },
        },
      },
    })
    .mockResolvedValue({
      data: {
        success: true,
        data: {
          task_id: 'cached-batch',
          status: 'succeeded',
          result: { channels },
        },
      },
    })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligencePreview
        taskId='cached-batch'
        channelId={1}
        questionIndex={0}
        model='fast'
      />
    </QueryClientProvider>
  )
  try {
    expect(
      (await screen.findByTitle('Generated animation preview')).getAttribute(
        'srcdoc'
      )
    ).toContain('<h1>fast</h1>')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000)
    })
    expect(get).toHaveBeenCalledTimes(1)
    view.rerender(
      <QueryClientProvider client={client}>
        <IntelligencePreview
          taskId='cached-batch'
          channelId={1}
          questionIndex={0}
          model='fast'
        />
        <IntelligencePreview
          taskId='cached-batch'
          channelId={1}
          questionIndex={0}
          model='slow'
        />
      </QueryClientProvider>
    )
    await waitFor(() => {
      const frames = screen.getAllByTitle('Generated animation preview')
      expect(frames).toHaveLength(2)
      expect(frames[1].getAttribute('srcdoc')).toContain('<h1>slow</h1>')
    })
    expect(get).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
    client.clear()
    vi.useRealTimers()
  }
})

it('reorders test groups from the drag handle and saves their settings in the new order', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: [
        {
          group: 'default',
          models: ['first'],
          endpoint: 'openai',
          enabled: false,
          times: ['09:00'],
          question_indexes: [0],
        },
        {
          group: 'vip',
          models: ['second'],
          endpoint: 'openai-response',
          enabled: true,
          times: ['12:00'],
          question_indexes: [0],
        },
      ],
      questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
    },
    catalog: { default: ['first'], vip: ['second'] },
    history: [],
  }
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, config) => ({
    data: { success: true, data: config },
  }))
  const client = new QueryClient()
  const actions = document.createElement('div')
  document.body.append(actions)
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <IntelligenceSettings data={data} />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    const handle = screen.getByRole('button', { name: 'Drag vip to reorder' })
    handle.focus()
    await user.keyboard('{ArrowUp}')
    expect(handle).toHaveFocus()
    expect(
      screen
        .getAllByRole('combobox', { name: 'Model Group' })
        .map((el) => el.textContent)
    ).toEqual(['vip', 'default'])
    expect(screen.getByRole('button', { name: 'Move vip up' })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Run all groups' })
    ).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(put.mock.calls[0][1]).toMatchObject({
      groups: [data.config.groups[1], data.config.groups[0]],
    })
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Run all groups' })
      ).toBeEnabled()
    )
  } finally {
    view.unmount()
    actions.remove()
    client.clear()
  }
})

it('collapses group settings with quick actions and preserves values across keyboard expansion', async () => {
  const data: IntelligenceMonitorData = {
    config: {
      groups: ['default', 'vip'].map((group) => ({
        group,
        models: ['model-a'],
        endpoint: 'openai' as const,
        enabled: false,
        times: ['09:00'],
        question_indexes: [0],
      })),
      questions: [{ name: 'Pelican', prompt: 'Draw a pelican' }],
    },
    catalog: { default: ['model-a'], vip: ['model-a'] },
    history: [],
  }
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { task_id: 'queued' } },
  })
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  const view = render(
    <QueryClientProvider client={client}>
      <IntelligenceSettings data={data} />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  try {
    const group = screen.getByRole('group', { name: 'vip' })
    const toggle = within(group).getByRole('button', { name: 'Collapse' })
    const endpoint = within(group).getByRole('combobox', {
      name: 'API Endpoint',
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(endpoint).not.toBeVisible()
    expect(
      within(group).getByRole('button', { name: 'Expand' })
    ).toHaveAttribute('aria-expanded', 'false')
    await user.click(
      within(group).getByRole('button', { name: 'Run this group' })
    )
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/status-monitor/intelligence/run',
        { group: 'vip' }
      )
    )
    await user.click(
      within(group).getByRole('button', { name: 'Remove group' })
    )
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    )
    expect(group).toBeVisible()
    const expand = within(group).getByRole('button', { name: 'Expand' })
    expand.focus()
    await user.keyboard(' ')
    expect(expand).toHaveAttribute('aria-expanded', 'true')
    expect(within(group).getByRole('combobox', { name: 'API Endpoint' })).toBe(
      endpoint
    )
    expect(endpoint).toBeVisible()
    expect(
      within(group).getAllByRole('button', { name: 'Run this group' })
    ).toHaveLength(1)
    await user.click(
      within(group).getByRole('combobox', { name: 'Reasoning Effort' })
    )
    await user.click(await screen.findByRole('option', { name: 'High' }))
    await user.click(within(group).getByRole('button', { name: 'Collapse' }))
    expect(
      within(group).getByRole('button', { name: 'Run this group' })
    ).toBeDisabled()
    await user.click(within(group).getByRole('button', { name: 'Move vip up' }))
    expect(
      within(group).getByRole('button', { name: 'Expand' })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(
      within(screen.getByRole('group', { name: 'default' })).getByRole(
        'button',
        { name: 'Collapse' }
      )
    ).toHaveAttribute('aria-expanded', 'true')
    await user.click(within(group).getByRole('button', { name: 'Expand' }))
    expect(
      within(group).getByRole('combobox', { name: 'Reasoning Effort' })
    ).toHaveTextContent('High')
    await user.click(within(group).getByRole('button', { name: 'Collapse' }))
    await user.click(
      within(group).getByRole('button', { name: 'Remove group' })
    )
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Remove',
      })
    )
    expect(screen.queryByRole('group', { name: 'vip' })).not.toBeInTheDocument()
    const remaining = screen.getByRole('group', { name: 'default' })
    await user.click(
      within(remaining).getByRole('button', { name: 'Collapse' })
    )
    expect(
      within(remaining).getByRole('button', { name: 'Remove group' })
    ).toBeDisabled()
  } finally {
    view.unmount()
    client.clear()
  }
})
