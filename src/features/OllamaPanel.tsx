import { useEffect, useRef, useState } from 'react'
import { BrainCircuit } from 'lucide-react'
import { ollama, type RunningModel } from '../core/llm'
import { runCoach } from '../core/coach-run'
import { emptyContext } from '../core/chess-facts'
import { useLab } from '../core/store'
import type { LlmSettings } from '../core/types'
import { Dialog, Field, NumberField, Toggle } from '../ui/common'
import { sizeLabel } from './EngineResources'

export function OllamaPanel() {
  const config = useLab(state => state.settings[0].llm)
  const confirmUnload = useLab(state => state.unloadModelPrompt)
  const [models, list] = useState<string[]>([])
  const [loaded, setLoaded] = useState<RunningModel[]>([])
  const [status, setStatus] = useState('')
  const [running, run] = useState(false)
  const [comparison, setComparison] = useState<{ model: string; first: number | null; elapsed: number; explanation: string; source?: string }[]>([])
  const [candidate, setCandidate] = useState('')
  const pending = useRef<{ token: string; controller: AbortController }>(null)
  const patch = (change: Partial<LlmSettings>) => {
    const state = useLab.getState()
    state.patchSettings({ llm: { ...state.settings[0].llm, ...change } })
  }
  const dismiss = () => useLab.setState({ unloadModelPrompt: false })
  async function connect(announce: boolean) {
    try {
      const [available, active] = await Promise.all([ollama.models(config.url), ollama.running(config.url)])
      list(available); setLoaded(active)
      if (announce) setStatus(available.length ? 'Ollama доступна · моделей ' + available.length : 'Установленных моделей нет.')
      if (!config.model && available.length) patch({ model: available[0] })
    } catch (error) { list([]); setLoaded([]); if (announce) setStatus(String(error)) }
  }
  useEffect(() => { void connect(false) }, [])
  function cancel() {
    pending.current?.controller.abort()
    if (pending.current) void ollama.cancel(pending.current.token).catch(() => undefined)
  }
  useEffect(() => () => cancel(), [])
  async function test() {
    const token = crypto.randomUUID()
    pending.current = { token, controller: new AbortController() }
    run(true); setStatus('Выполняется локальный запрос…')
    try { setStatus(await ollama.test(config, token)); await connect(false) }
    catch (error) { setStatus(String(error)) }
    finally { run(false); pending.current = null }
  }
  async function compare() {
    if (!candidate || candidate === config.model) return
    run(true); setComparison([]); setStatus('Сравниваем два ответа на вопрос о начальной позиции…')
    const controller = new AbortController()
    try {
      for (const model of [config.model, candidate]) {
        if (controller.signal.aborted) break
        const token = crypto.randomUUID()
        pending.current = { token, controller }
        const start = performance.now()
        let first: number | null = null
        const answer = await runCoach({ context: emptyContext, question: 'Как белым начать борьбу за центр?',
          mode: 'quick', history: [], settings: { ...config, provider: 'ai', model, quickModel: model, keepAlive: 0 }, force: 'ai',
          token, signal: controller.signal, stage: () => {}, progress: (draft, thinking) => {
            if (first === null && (draft || thinking)) first = Math.round(performance.now() - start)
          } })
        if (!controller.signal.aborted) setComparison(rows => [...rows, { model, first, elapsed: Math.round(performance.now() - start),
          explanation: answer.explanation, source: answer.provider }])
      }
      setStatus(controller.signal.aborted ? 'Сравнение отменено.' : 'Сравнение завершено.')
    } catch (error) { setStatus(String(error)) } finally { pending.current = null; run(false); await connect(false) }
  }
  function model(label: string, key: 'model' | 'quickModel' | 'deepModel') {
    return <Field label={label}><select value={config[key]} onChange={e => patch({ [key]: e.target.value })}>
      <option value="">{key === 'model' ? 'Автовыбор при подключении' : 'Основная модель'}</option>
      {[...new Set([...(config[key] ? [config[key]] : []), ...models])].map(name => <option key={name}>{name}</option>)}
    </select></Field>
  }
  return <section className="panel stack llm-settings">
    <h2><BrainCircuit size={18} /> Локальный Ollama</h2>
    <div className="form-grid">
      <Field label="Локальный адрес"><input value={config.url} onChange={e => patch({ url: e.target.value })} /></Field>
      {model('Основная модель', 'model')}{model('Быстрые ответы', 'quickModel')}{model('Подробные ответы', 'deepModel')}
      <NumberField label="Таймаут, мс" value={config.timeout} min={300} max={90000} onChange={timeout => patch({ timeout })} />
      <NumberField label="Удержание модели, сек." value={config.keepAlive} min={0} max={900} onChange={keepAlive => patch({ keepAlive })} />
      <NumberField label="Контекст, токенов" value={config.context} min={1024} max={8192} step={512} onChange={context => patch({ context })} />
      <NumberField label="Лимит ответа, токенов" value={config.tokens} min={64} max={1600} step={64} onChange={tokens => patch({ tokens })} />
      <NumberField label="Температура" value={config.temperature} min={0} max={1} step={0.05} onChange={temperature => patch({ temperature })} />
      <Field label="Приоритет вычислений"><select value={config.priority} onChange={e => patch({ priority: e.target.value as LlmSettings['priority'] })}>
        <option value="game">Активная партия</option><option value="balanced">По готовности GPU</option>
        <option value="coach">Тренер</option><option value="economy">Экономия · Ollama на CPU</option>
      </select></Field>
    </div>
    <div className="form-grid">
      <Toggle label="Режим рассуждений модели" value={config.thinking} onChange={thinking => patch({ thinking })} />
      <Toggle label="Показывать необработанный поток рассуждений" value={config.showThinking} onChange={showThinking => patch({ showThinking })} />
      <Toggle label="Разрешать запросы шахматных инструментов" value={config.toolCalling} onChange={toolCalling => patch({ toolCalling })} />
      <Toggle label="Разрешать Hybrid автоматически запускать ИИ" value={config.hybridAutomation} onChange={hybridAutomation => patch({ hybridAutomation })} />
    </div>
    <div className="row wrap">
      <button className="secondary" disabled={running} onClick={() => void connect(true)}>Проверить подключение</button>
      <button className="primary" disabled={running || !config.model} onClick={() => void test()}>Тестовый запрос</button>
      <button className="secondary" disabled={!running} onClick={cancel}>Отменить</button>
      <button className="secondary" disabled={running || !config.model} onClick={() => useLab.setState({ unloadModelPrompt: true })}>Выгрузить модель</button>
    </div>
    {status && <div className="game-state" role="status">{status}</div>}
    <details open={loaded.length > 0}><summary>Модели в памяти Ollama · {loaded.length}</summary>
      {loaded.map(row => <div className="record-line" key={row.name}><span>{row.name}</span>
        <small>{sizeLabel(row.size)} · VRAM {row.size_vram == null ? '—' : sizeLabel(row.size_vram)}{row.context_length ? ' · ' + row.context_length + ' токенов' : ''}</small></div>)}
    </details>
    <details><summary>Сравнить локальные модели</summary><div className="stack detail-body">
      <Field label="Модель для сравнения"><select value={candidate} onChange={e => setCandidate(e.target.value)}>
        <option value="">Выберите вторую модель</option>{models.filter(name => name !== config.model).map(name => <option key={name}>{name}</option>)}
      </select></Field>
      <button className="secondary" disabled={running || !models.includes(config.model) || !candidate || candidate === config.model}
        onClick={() => void compare()}>Сравнить на одной позиции</button>
      {comparison.map(row => <div className="subsection stack" key={row.model}><strong>{row.model}</strong>
        <small>Первый фрагмент {row.first == null ? '—' : row.first + ' мс'} · всего {row.elapsed} мс · {row.source === 'model' ? 'AI Coach' : 'Smart Coach'}</small>
        <p>{row.explanation}</p></div>)}
    </div></details>
    {confirmUnload && <Dialog title="Выгрузить модель Ollama" close={dismiss}><div className="modal-body stack">
      <p className="muted">{config.model || 'Модель не выбрана'}. Другие приложения могут использовать этот экземпляр Ollama.</p>
      <button className="primary" disabled={!config.model || running} onClick={() => {
        dismiss(); void ollama.unload(config).then(() => { setStatus('Команда выгрузки отправлена.'); return connect(false) }).catch(error => setStatus(String(error)))
      }}>Подтвердить выгрузку</button>
    </div></Dialog>}
  </section>
}
