import { invoke } from '@tauri-apps/api/core'
import type { LlmSettings } from './types'

export interface LlmAdapter {
  models(address: string): Promise<string[]>
  test(config: LlmSettings, token: string): Promise<string>
  cancel(token: string): Promise<void>
  unload(config: LlmSettings): Promise<void>
}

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
}
