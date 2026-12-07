import { Channel, invoke } from '@tauri-apps/api/core'
import type { LlmSettings } from './types'

export interface LlmAdapter {
  models(address: string): Promise<string[]>
  test(config: LlmSettings, token: string): Promise<string>
  cancel(token: string): Promise<void>
  unload(config: LlmSettings): Promise<void>
  running(address: string): Promise<RunningModel[]>
  chat(config: LlmSettings, token: string, messages: LlmMessage[], options: { format?: object; tools?: object[] },
    consume: (part: ChatChunk) => void): Promise<ChatChunk>
}

export type RunningModel = { name: string; size: number; size_vram?: number; context_length?: number }
export type ToolCall = { function: { name: string; arguments: Record<string, unknown> } }
export type LlmMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_name?: string; tool_calls?: ToolCall[] }
export type ChatChunk = { message?: { content?: string; thinking?: string; tool_calls?: ToolCall[] };
  done?: boolean; eval_count?: number; eval_duration?: number; load_duration?: number; prompt_eval_count?: number }

export const ollama: LlmAdapter = {
  async models(address) {
    const status = await invoke<{ models?: { name: string }[] }>('ollama_models', { address })
    return status.models?.map(row => row.name) ?? []
  },
  async test({ url: address, model, timeout, keepAlive }, token) {
    const result = await invoke<{ response?: string }>('ollama_test', { address, model, timeout, keepAlive, token })
    return result.response?.trim() || 'Модель вернула пустой ответ.'
  },
  cancel: token => invoke('ollama_cancel', { token }),
  unload: ({ url: address, model }) => invoke('ollama_unload', { address, model }),
  async running(address) {
    const response = await invoke<{ models?: RunningModel[] }>('ollama_running', { address })
    return response.models ?? []
  },
  async chat(config, token, messages, options, consume) {
    const output = new Channel<ChatChunk>()
    let sequence = 0
    output.onmessage = part => { sequence++; consume(part) }
    const final = await invoke<ChatChunk>('ollama_chat', { output, request: {
      address: config.url, model: config.model, timeout: config.timeout, keepAlive: config.keepAlive,
      context: config.context, temperature: config.temperature, tokens: config.tokens, thinking: config.thinking,
      economy: config.priority === 'economy', token, messages, ...options,
    } })
    if (!sequence && final.message) consume(final)
    return final
  },
}
