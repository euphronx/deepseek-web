import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import { normalizeLocation, type UserLocation } from './location.js'
import { isOfficialBaseUrl, normalizeBaseUrl } from './providerUrl.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 推理强度，对应 Chat Completions 的 reasoning_effort */
export type ReasoningEffort = 'low' | 'high' | 'max'

/** 服务端内容审核档位；不带 safety_check 时服务端按 low 处理，所以没有单独的关闭档 */
export type SafetyLevel = 'high' | 'low'

/** 模型接受的输入类型：未声明按文本处理，数组里没有 'image' 就是明确不支持 */
export type ModelModality = 'text' | 'image'

/** 模型单价：每百万 token 的标准价（高峰时段价，空闲时段减半），只带一种币种 */
export type ModelPricing = {
  currency: 'CNY' | 'USD'
  /** 输入 / 缓存命中 */
  cacheHitInput: number
  /** 输入 / 缓存未命中 */
  cacheMissInput: number
  /** 输出（含思考） */
  output: number
}

/** 一个模型：`id` 发给 API，`name` 只用于显示；能力字段未声明时继承 provider 默认 */
export type ModelProfile = {
  /** 模型标识，如 deepseek-flash */
  id: string
  /** 显示名，如 DeepSeek-V4-Flash */
  name: string
  /** 请求+回复合计的上下文窗口（token）；未声明时继承 provider 默认 */
  contextWindow?: number
  /** 单次回复的最大输出 token 数；未声明时继承 provider 默认 */
  maxTokens?: number
  /** 输入模态；未声明时继承 provider 默认 */
  inputModalities?: ModelModality[]
  /** 该模型支持的推理强度，由弱到强；空表示不支持深度思考 */
  reasoningEfforts?: ReasoningEffort[]
  /** 计价单价；未填时只显示用量、不显示金额（第三方模型默认没有） */
  pricing?: ModelPricing
}

/** 一个模型供应商：端点 + 凭据 + 输入模态默认值；容量属于模型，不在这里设 */
export type ModelProvider = {
  id: string
  /** 显示名，如「DeepSeek 官方」 */
  name: string
  /** API 根地址，不含 /chat/completions；留空用构建期默认地址 */
  baseUrl: string
  apiKey: string
  /** provider 级默认输入模态：模型没声明时用它 */
  defaultInputModalities?: ModelModality[]
  /** 该 provider 下可选的模型；至少一个 */
  models: ModelProfile[]
}

/** 全部推理强度，由弱到强 */
export const ALL_EFFORTS: ReasoningEffort[] = ['low', 'high', 'max']

/** DeepSeek 官方标准价（高峰时段，元 / 百万 token）：缓存命中输入、未命中输入、输出 */
const OFFICIAL_PRICING: Record<string, ModelPricing> = {
  'deepseek-flash': { currency: 'CNY', cacheHitInput: 0.04, cacheMissInput: 2, output: 8 },
  'deepseek-v4-pro': { currency: 'CNY', cacheHitInput: 0.3, cacheMissInput: 9, output: 27 },
}

/** 内置 provider：DeepSeek 官方，开箱即用 */
export const DEFAULT_PROVIDER: ModelProvider = {
  id: 'deepseek',
  name: 'DeepSeek',
  baseUrl: '',
  apiKey: '',
  // DeepSeek 官方模型都能看图，这里给 provider 级默认，模型不必逐个声明
  defaultInputModalities: ['text', 'image'],
  models: [
    {
      id: 'deepseek-flash',
      name: 'DeepSeek-V4-Flash',
      // 与官方模型卡一致：1M 上下文，单次最多 384K 输出
      contextWindow: 1_048_576,
      maxTokens: 393_216,
      inputModalities: ['text', 'image'],
      reasoningEfforts: ALL_EFFORTS,
      pricing: OFFICIAL_PRICING['deepseek-flash'],
    },
  ],
}

/** 当前选中的模型：provider + 模型标识 */
export type ModelSelection = {
  providerId: string
  modelId: string
}

/** 本机设置，存 localStorage */
type Settings = {
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  /** 服务端内容审核档位 */
  safetyLevel: SafetyLevel
  siderCollapsed: boolean
  /** 已配置的模型供应商；至少有一个 */
  providers: ModelProvider[]
  /** 当前用于对话的供应商 id */
  activeProviderId: string
  /** 当前用于对话的模型标识 */
  activeModelId: string
  /** 推理强度 */
  effort: ReasoningEffort
}

const KEYS = {
  locale: 'chat:locale',
  location: 'chat:location',
  themePreference: 'chat:theme-preference',
  ttsVoice: 'chat:tts-voice',
  thinking: 'chat:thinking',
  search: 'chat:search',
  safetyLevel: 'chat:safety-level',
  siderCollapsed: 'chat:sider-collapsed',
  providers: 'chat:providers',
  activeProviderId: 'chat:active-provider',
  activeModelId: 'chat:active-model',
  effort: 'chat:effort',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/** 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。 */
export const isChineseBrowser = (): boolean =>
  (typeof navigator === 'undefined' ? 'zh' : navigator.language).toLowerCase().startsWith('zh')

const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => (read(KEYS.ttsVoice) === 'tide' ? 'tide' : 'stella')

/** 校验模态数组；非法值一律丢弃，读出来只有 'text' / 'image' */
const readModalities = (value: unknown): ModelModality[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const list = value.filter((item): item is ModelModality => item === 'text' || item === 'image')
  return list.length > 0 ? list : undefined
}

/** 读取正整数能力值；非法或非正数一律视为未声明 */
const readPositiveInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined

/** 读取推理强度数组；只保留合法值并按由弱到强排序，空数组视为不支持 */
const readEfforts = (value: unknown): ReasoningEffort[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const list = ALL_EFFORTS.filter((effort) => value.includes(effort))
  return list.length > 0 ? list : undefined
}

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

/** 读模型单价：只收 CNY/USD 与非负有限数，格式不对按未填处理 */
const readPricing = (value: unknown): ModelPricing | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const item = value as Record<string, unknown>
  const currency = item.currency === 'CNY' || item.currency === 'USD' ? item.currency : undefined
  const rates = [item.cacheHitInput, item.cacheMissInput, item.output]
  const valid = rates.every(
    (rate) => typeof rate === 'number' && Number.isFinite(rate) && rate >= 0
  )
  return currency && valid
    ? {
        currency,
        cacheHitInput: item.cacheHitInput as number,
        cacheMissInput: item.cacheMissInput as number,
        output: item.output as number,
      }
    : undefined
}

/** 把一个模型收敛成合法值；id 缺失的条目返回 null 由调用方丢弃 */
const normalizeModel = (value: unknown): ModelProfile | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const item = value as Record<string, unknown>
  const id = readString(item.id)
  if (!id) {
    return null
  }
  return {
    id,
    name: readString(item.name) ?? id,
    contextWindow: readPositiveInt(item.contextWindow),
    maxTokens: readPositiveInt(item.maxTokens),
    inputModalities: readModalities(item.inputModalities),
    reasoningEfforts: readEfforts(item.reasoningEfforts),
    pricing: readPricing(item.pricing),
  }
}

/** 把一个 provider 收敛成合法值；没有可用模型时返回 null */
const normalizeProvider = (value: unknown): ModelProvider | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const item = value as Record<string, unknown>
  const id = readString(item.id)
  if (!id) {
    return null
  }
  const models = Array.isArray(item.models)
    ? item.models.map(normalizeModel).filter((model): model is ModelProfile => model !== null)
    : []
  if (models.length === 0) {
    return null
  }
  return {
    id,
    name: readString(item.name) ?? id,
    baseUrl: readString(item.baseUrl) ?? '',
    apiKey: readString(item.apiKey) ?? '',
    defaultInputModalities: readModalities(item.defaultInputModalities),
    models,
  }
}

/** 读取 provider 列表；没有记录时用内置默认 */
const initialProviders = (): ModelProvider[] => {
  try {
    const raw = read(KEYS.providers)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const list = parsed
          .map(normalizeProvider)
          .filter((provider): provider is ModelProvider => provider !== null)
        if (list.length > 0) {
          // 内置 provider 的模型由本文件维护，老存储里缺容量时按官方值补上
          return list.map((provider) =>
            provider.id === DEFAULT_PROVIDER.id
              ? {
                  ...provider,
                  defaultInputModalities:
                    provider.defaultInputModalities ?? DEFAULT_PROVIDER.defaultInputModalities,
                  models: provider.models.map((model) => {
                    const presets = DEFAULT_PROVIDER.models.find((item) => item.id === model.id)
                    return presets
                      ? {
                          ...model,
                          contextWindow: model.contextWindow ?? presets.contextWindow,
                          maxTokens: model.maxTokens ?? presets.maxTokens,
                          inputModalities: model.inputModalities ?? presets.inputModalities,
                          reasoningEfforts: model.reasoningEfforts ?? presets.reasoningEfforts,
                          pricing: model.pricing ?? presets.pricing,
                        }
                      : { ...model, pricing: model.pricing ?? OFFICIAL_PRICING[model.id] }
                  }),
                }
              : provider
          )
        }
      }
    }
  } catch {
    // 存储损坏时用内置默认
  }
  // 什么都没有就从内置 provider 开始：Key 为空，首次进入会引导填写
  return [DEFAULT_PROVIDER]
}

/** 首次运行时把内置 provider 与默认选择落盘，之后都从存储读 */
const persistInitialProviders = (providers: ModelProvider[], selection: ModelSelection) => {
  if (read(KEYS.providers) !== null) {
    return
  }
  write(KEYS.providers, JSON.stringify(providers))
  write(KEYS.activeProviderId, selection.providerId)
  write(KEYS.activeModelId, selection.modelId)
}

/** 当前选择：没有记录时用第一个 provider 的第一个模型 */
const initialSelection = (providers: ModelProvider[]): ModelSelection => {
  const providerId = read(KEYS.activeProviderId)
  const provider = providers.find((item) => item.id === providerId) ?? providers[0]
  const modelId = read(KEYS.activeModelId)
  const model = provider.models.find((item) => item.id === modelId) ?? provider.models[0]
  return { providerId: provider.id, modelId: model.id }
}

const initialEffort = (): ReasoningEffort => {
  const saved = read(KEYS.effort)
  return saved === 'low' || saved === 'max' ? saved : 'high'
}

/** 安全档位：历史存的 none 与 low 等价（都不带 safety_check），归到 low；读不到按默认的 high */
const initialSafetyLevel = (): SafetyLevel => {
  const saved = read(KEYS.safetyLevel)
  return saved === 'low' || saved === 'none' ? 'low' : 'high'
}

const initialProviderList = initialProviders()
const initialActiveSelection = initialSelection(initialProviderList)
persistInitialProviders(initialProviderList, initialActiveSelection)

export const useSettings = create<Settings>(() => ({
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  safetyLevel: initialSafetyLevel(),
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  providers: initialProviderList,
  activeProviderId: initialActiveSelection.providerId,
  activeModelId: initialActiveSelection.modelId,
  effort: initialEffort(),
}))

/** 当前供应商；列表异常时回落到内置默认值 */
export const getActiveProvider = (): ModelProvider => {
  const { providers, activeProviderId } = useSettings.getState()
  return providers.find((provider) => provider.id === activeProviderId) ?? providers[0] ?? DEFAULT_PROVIDER
}

/** 当前模型；模型被删后回落到该 provider 的第一个模型 */
export const getActiveModelProfile = (): ModelProfile => {
  const provider = getActiveProvider()
  const { activeModelId } = useSettings.getState()
  return provider.models.find((model) => model.id === activeModelId) ?? provider.models[0]
}

/** 当前供应商的 API Key；请求、上传、语音都用它 */
export const getApiKey = (): string => getActiveProvider().apiKey

/** 当前供应商的 API 根地址；留空或用不了时用构建期默认值 */
export const getApiBaseUrl = (): string =>
  normalizeBaseUrl(getActiveProvider().baseUrl) || __API_ORIGIN__

/** 一次请求要用的凭据与地址；两者必须同一次读取，否则中途切换供应商会把 A 的 Key 打到 B 的地址上 */
export type ApiConnection = { apiKey: string; baseUrl: string }

/** 由某个 provider 取出 connection；地址按同一套规则规范化后使用 */
export const connectionOf = (provider: ModelProvider): ApiConnection => ({
  apiKey: provider.apiKey,
  baseUrl: normalizeBaseUrl(provider.baseUrl) || __API_ORIGIN__,
})

/** 当前生效的 connection 快照 */
export const getActiveConnection = (): ApiConnection => connectionOf(getActiveProvider())

/** 当前模型标识；请求里的 model 字段 */
export const getActiveModel = (): string => getActiveModelProfile().id

/**
 * 是否为 DeepSeek 官方供应商：只有官方支持搜索/读链接工具、safety_check、
 * title、latest_reminder 与 beta 续写。地址留空也算。
 */
export const isDeepSeekProvider = (provider: ModelProvider): boolean => {
  const base = normalizeBaseUrl(provider.baseUrl)
  return base === '' || isOfficialBaseUrl(base)
}

/** 当前供应商是否支持 DeepSeek 扩展能力 */
export const activeSupportsExtensions = (): boolean => isDeepSeekProvider(getActiveProvider())

/** 模型是否接受某个输入类型：模型声明优先，其次 provider 默认，最后按仅文本 */
export const modelAccepts = (
  provider: ModelProvider,
  model: ModelProfile | undefined,
  modality: ModelModality
): boolean =>
  (model?.inputModalities ?? provider.defaultInputModalities ?? ['text']).includes(modality)
/** 当前模型是否接受图片输入 */
export const activeAcceptsImage = (): boolean =>
  modelAccepts(getActiveProvider(), getActiveModelProfile(), 'image')

/** 模型支持的推理强度，由弱到强；不设 provider 级默认，未声明即不支持 */
export const modelEfforts = (model: ModelProfile | undefined): ReasoningEffort[] =>
  model?.reasoningEfforts ?? []

/** 模型是否支持深度思考 */
export const modelSupportsReasoning = (model: ModelProfile | undefined): boolean =>
  modelEfforts(model).length > 0

/** 当前模型是否支持深度思考 */
export const activeSupportsReasoning = (): boolean =>
  modelSupportsReasoning(getActiveModelProfile())

/** 收敛到该模型支持的档位：不支持就回落到最强档 */
export const resolveEffort = (
  model: ModelProfile | undefined,
  effort: ReasoningEffort
): ReasoningEffort | undefined => {
  const efforts = modelEfforts(model)
  if (efforts.length === 0) {
    return undefined
  }
  return efforts.includes(effort) ? effort : efforts[efforts.length - 1]
}

/** 当前模型的单次输出上限；未声明时返回 undefined，由服务端决定 */
export const getActiveMaxTokens = (): number | undefined => getActiveModelProfile().maxTokens

/** 当前模型的上下文窗口；未声明时返回 undefined，不裁剪历史 */
export const getActiveContextWindow = (): number | undefined =>
  getActiveModelProfile().contextWindow

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

const persistProviders = (providers: ModelProvider[]) => {
  write(KEYS.providers, JSON.stringify(providers))
  useSettings.setState({ providers })
}

/** 新增或更新一个 provider（按 id 匹配）；地址落盘前统一规范化 */
export const saveProvider = (provider: ModelProvider) => {
  const { providers } = useSettings.getState()
  const next = { ...provider, baseUrl: normalizeBaseUrl(provider.baseUrl) }
  const exists = providers.some((item) => item.id === next.id)
  persistProviders(
    exists
      ? providers.map((item) => (item.id === next.id ? next : item))
      : [...providers, next]
  )
}

/** 删除 provider：内置的不能删，其余至少留一个 */
export const removeProvider = (id: string) => {
  if (id === DEFAULT_PROVIDER.id) {
    return
  }
  const { providers, activeProviderId } = useSettings.getState()
  if (providers.length <= 1) {
    return
  }
  const next = providers.filter((provider) => provider.id !== id)
  persistProviders(next)
  if (!next.some((provider) => provider.id === activeProviderId)) {
    setActiveModel(next[0].id, next[0].models[0].id)
  }
}

/** 是否为内置 provider；界面上不提供删除入口 */
export const isBuiltinProvider = (provider: ModelProvider): boolean =>
  provider.id === DEFAULT_PROVIDER.id

/** 切换当前模型；不属于该 provider 时回落到它的第一个模型 */
export const setActiveModel = (providerId: string, modelId: string) => {
  const provider = useSettings.getState().providers.find((item) => item.id === providerId)
  const resolvedModelId =
    provider?.models.find((model) => model.id === modelId)?.id ?? provider?.models[0]?.id
  write(KEYS.activeProviderId, providerId)
  write(KEYS.activeModelId, resolvedModelId ?? null)
  useSettings.setState({
    activeProviderId: providerId,
    activeModelId: resolvedModelId ?? '',
  })
}

export const setEffort = (effort: ReasoningEffort) => {
  write(KEYS.effort, effort)
  useSettings.setState({ effort })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

/** 设置内容审核档位 */
export const setSafetyLevel = (safetyLevel: SafetyLevel) => {
  write(KEYS.safetyLevel, safetyLevel)
  useSettings.setState({ safetyLevel })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
