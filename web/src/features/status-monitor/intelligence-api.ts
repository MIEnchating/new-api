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
import { z } from 'zod'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export const intelligenceConfigSchema = z
  .object({
    questions: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          prompt: z
            .string()
            .trim()
            .min(1)
            .refine((value) => new TextEncoder().encode(value).length <= 8000),
        })
      )
      .min(1)
      .max(5),
    groups: z
      .array(
        z
          .object({
            group: z.string().trim().min(1).max(64),
            model: z.string().trim().max(255).optional(),
            mode: z.enum(['local', 'external']).optional(),
            benchmark: z.enum(['candy', 'pelican', 'creative']).optional(),
            local_fallback: z.boolean().optional(),
            models: z
              .array(z.string().trim().min(1).max(255))
              .max(50)
              .optional(),
            endpoint: z.enum([
              'openai',
              'openai-response',
              'anthropic',
              'gemini',
            ]),
            question_indexes: z
              .array(z.number().int().min(0))
              .max(5)
              .nullable()
              .optional(),
            reasoning_effort: z.enum(['', 'low', 'medium', 'high']).optional(),
            enabled: z.boolean(),
            times: z
              .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/))
              .max(24),
          })
          .refine(
            (value) => (value.models?.length ?? 0) > 0 || Boolean(value.model),
            {
              path: ['models'],
              message:
                'Select between 1 and 50 models for intelligence testing',
            }
          )
          .refine((value) => !value.enabled || value.times.length > 0)
          .refine((value) => new Set(value.times).size === value.times.length, {
            path: ['times'],
            message: 'Execution times must be unique and use HH:mm',
          })
      )
      .min(1)
      .max(50),
  })
  .superRefine((config, ctx) => {
    const groupsByName = new Map<string, number[]>()
    config.groups.forEach((group, index) => {
      const groupIndexes = groupsByName.get(group.group) ?? []
      groupIndexes.push(index)
      groupsByName.set(group.group, groupIndexes)

      if (new Set(group.models).size !== (group.models?.length ?? 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['groups', index, 'models'],
          message:
            'Each intelligence test model must be unique within its group',
        })
      }
      const selected = group.question_indexes
      if (
        selected &&
        (group.mode !== 'external' || group.local_fallback) &&
        ((selected.length === 0 && group.mode !== 'external') ||
          new Set(selected).size !== selected.length ||
          selected.some((question) => question >= config.questions.length))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['groups', index, 'question_indexes'],
          message: 'Select at least one valid, unique question for each group',
        })
      }
    })
    for (const [group, indexes] of groupsByName) {
      if (group.trim() && indexes.length > 1) {
        for (const index of indexes) {
          ctx.addIssue({
            code: 'custom',
            path: ['groups', index, 'group'],
            message: 'Each intelligence test group must be unique',
          })
        }
      }
    }
  })
export type IntelligenceConfig = z.infer<typeof intelligenceConfigSchema>
export type IntelligenceAttempt = {
  request_id: string
  upstream_request_id?: string
  latency_ms: number
  http_status?: number
  error: string
}
export type IntelligenceExternalResult = {
  benchmark: string
  status: string
  phase?: string
  answer?: string
  duration_ms?: number
  input_tokens?: number
  output_tokens?: number
  quality?: string
  label?: string
  reason?: string
}
export type IntelligenceRetryTarget = {
  group: string
  model: string
  channel_id?: number
  question_index?: number
}
export type IntelligenceTask = {
  retries?: (IntelligenceRetryTarget & { revision: string })[]
  retry?: (IntelligenceRetryTarget & { revision?: string }) | null
  task_id: string
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  created_at: number
  updated_at: number
  groups?: {
    group: string
    model: string
    endpoint: string
    reasoning_effort?: string
  }[]
  reasoning_effort?: string
  group: string
  model: string
  endpoint: string
  state?: {
    processed: number
    total: number
    progress: number
    models?: {
      group: string
      model: string
      total: number
      processed: number
      failed: number
    }[]
  }
  error: string
  result?: {
    channels: {
      group?: string
      model?: string
      endpoint?: string
      benchmark?: string
      fallback_source?: 'local'
      external_error?: string
      attempts?: IntelligenceAttempt[]
      revision?: string
      retry_count?: number
      http_status?: number
      request_id?: string
      upstream_request_id?: string
      channel_name?: string
      channel_id: number
      question_index: number
      question_name: string
      html?: string
      has_html?: boolean
      external_result?: IntelligenceExternalResult
      latency_ms: number
      tokens_per_second?: number
      average_tps?: boolean
      error: string
    }[]
  }
}
export type IntelligenceMonitorData = {
  config: IntelligenceConfig
  catalog: Record<string, string[]>
  group_order?: string[]
  history: IntelligenceTask[]
}
type Response<T> = { success: boolean; message?: string; data: T }
const endpoint = '/api/status-monitor/intelligence'
export const intelligenceQueryKey = [
  'status-monitor',
  'intelligence',
  'settings',
]
export const intelligenceResultsQueryKey = [
  'status-monitor',
  'intelligence',
  'results',
]

export async function getIntelligenceResults() {
  const response = await api.get<
    Response<{ history: IntelligenceTask[]; group_order?: string[] }>
  >(`${endpoint}/results`)
  return requireServerSuccess(response.data).data
}

export async function getIntelligenceMonitor() {
  const response = await api.get<Response<IntelligenceMonitorData>>(endpoint)
  return requireServerSuccess(response.data).data
}
export async function saveIntelligenceConfig(config: IntelligenceConfig) {
  const response = await api.put<Response<IntelligenceConfig>>(endpoint, config)
  return requireServerSuccess(response.data).data
}
export async function runIntelligenceTest(group?: string) {
  const response = await api.post<Response<IntelligenceTask>>(
    `${endpoint}/run`,
    group ? { group } : {}
  )
  return requireServerSuccess(response.data).data
}

export async function getIntelligenceResult(taskId: string) {
  const response = await api.get<Response<IntelligenceTask>>(
    `${endpoint}/results/${encodeURIComponent(taskId)}`
  )
  return requireServerSuccess(response.data).data
}

export async function deleteIntelligenceRecord(taskId: string) {
  const response = await api.delete<Response<unknown>>(
    `${endpoint}/results/${encodeURIComponent(taskId)}`
  )
  return requireServerSuccess(response.data)
}

export async function retryIntelligenceModel(input: {
  taskId: string
  target: IntelligenceRetryTarget
}) {
  const response = await api.post<Response<IntelligenceTask>>(
    `${endpoint}/results/${encodeURIComponent(input.taskId)}/retry`,
    input.target
  )
  return requireServerSuccess(response.data).data
}
