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
import { getCCSwitchUsageBaseUrl, type CCSwitchApiFormat } from './cc-switch'

export const MAGPIE_LATEST_RELEASE_URL =
  'https://github.com/yetone/magpie-releases/releases/latest'

// ParseImport reads the first 200 entries of a single comma-separated list.
export const MAGPIE_MODEL_LIMIT = 200

// The key's model list only contains IDs. Group known image generators for
// display without changing the IDs or treating vision inputs as generators.
export function isMagpieImageModel(id: string): boolean {
  return /(?:^|[/:._-])(?:gpt-image|chatgpt-image|dall-e|qwen-image|z-image|imagen|flux|seedream|stable-diffusion|stable-image|sdxl|nano-banana|recraft|ideogram|midjourney|grok-imagine-image|wanx?[\d.]*-(?:image|t2i)|gemini-[\w.-]*image)(?:$|[/:._-])/i.test(
    id
  )
}

export const MAGPIE_API_FORMATS = {
  openai_responses: 'responses',
  openai_chat: 'chat',
  anthropic: 'anthropic',
  gemini_native: 'gemini',
} as const satisfies Record<CCSwitchApiFormat, string>

export function getMagpieEndpoint(
  address: string,
  format: CCSwitchApiFormat
): string {
  const base = getCCSwitchUsageBaseUrl(address)
  if (format === 'anthropic') return base
  if (format === 'gemini_native') return `${base}/v1beta`
  return `${base}/v1`
}

export function getMagpieBalance(
  endpoint: string,
  usageBaseUrl: string,
  labels: {
    account?: string
    key: string
    used: string
    total: string
    unlimited?: string
  },
  quotaPerUnit?: number
) {
  const base = getCCSwitchUsageBaseUrl(usageBaseUrl)
  if (!URL.canParse(base)) return null
  const url = new URL(base)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return null
  }
  const balanceUrl = `${base}/api/usage/token/`
  const keyUsed = labels.unlimited
    ? `${labels.key} (${labels.unlimited}) · ${labels.used}`
    : labels.used
  // Use the standard response even when the console is newer than the relay.
  const fields: string[] = []
  if (labels.account) {
    fields.push(
      `${labels.account}:$data.account.total_available/data.quota_per_unit`,
      `${labels.used}:$data.user_quota.total_used/data.quota_per_unit`
    )
  }
  if (!labels.unlimited) {
    fields.push(`${labels.key}:$data.total_available/data.quota_per_unit`)
  }
  fields.push(`${keyUsed}:$data.total_used/data.quota_per_unit`)
  const usagePath = fields.join(';')
  if (!labels.unlimited) {
    fields.push(`${labels.total}:$data.total_granted/data.quota_per_unit`)
  }
  if (labels.account) {
    fields.splice(
      2,
      0,
      `${labels.total}:$(data.account.total_available+data.user_quota.total_used)/data.quota_per_unit`
    )
  }
  const fullPath = fields.join(';')
  // Import links allow 200 UTF-8 bytes and only the API host. The editor
  // accepts the full expression, including totals, on a separate host.
  const candidates = [fullPath, usagePath]
  if (quotaPerUnit && Number.isSafeInteger(quotaPerUnit) && quotaPerUnit > 0) {
    candidates.push(
      usagePath.replaceAll('/data.quota_per_unit', `/${quotaPerUnit}`)
    )
  }
  const path = candidates.find(
    (candidate) => new TextEncoder().encode(candidate).length <= 200
  )
  if (!path || url.host !== new URL(endpoint).host) {
    return { url: balanceUrl, path: fullPath, fullPath, manual: true }
  }
  return { url: balanceUrl, path, fullPath, manual: false }
}

export function buildMagpieURL(props: {
  name: string
  apiKey: string
  apiFormat: CCSwitchApiFormat
  endpoint: string
  serverAddress: string
  models: string[]
  balance: ReturnType<typeof getMagpieBalance>
  iconUrl?: string
}): string {
  const endpoint = getMagpieEndpoint(props.endpoint, props.apiFormat)
  const serverAddress = props.serverAddress.trim().replace(/\/+$/, '')
  const params = new URLSearchParams({
    name: props.name.trim(),
    // Magpie derives ASCII-only IDs. A Chinese site name can otherwise
    // become the reserved ID "magpie", or yield no usable ID at all.
    id: `new-api-${new URL(endpoint).host}-${props.name}`,
    key: props.apiKey,
    [MAGPIE_API_FORMATS[props.apiFormat]]: endpoint,
    website: serverAddress,
  })
  const models = [
    ...new Set(props.models.map((model) => model.trim()).filter(Boolean)),
  ]
  if (models.length > 0) params.set('models', models.join(','))
  if (props.balance && !props.balance.manual) {
    params.set('balance', props.balance.url)
    params.set('balance_path', props.balance.path)
  }
  if (props.iconUrl) {
    try {
      const icon = new URL(props.iconUrl, `${serverAddress}/`)
      const host = icon.hostname
      const [first, second] = host.split('.').map(Number)
      const isLocal =
        host === 'localhost' ||
        host.endsWith('.local') ||
        first === 127 ||
        first === 10 ||
        (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168) ||
        host === '[::1]' ||
        /^\[f[cd][0-9a-f]{2}:/.test(host)
      if (
        icon.protocol === 'https:' &&
        !icon.username &&
        !icon.password &&
        !icon.hash &&
        !isLocal
      ) {
        params.set('icon', icon.href)
      }
    } catch {
      // An invalid optional logo must not prevent importing the provider.
    }
  }
  return `magpie://import?${params.toString()}`
}
