import type { ValleyPluginApi, ValleyPluginModule } from '@valley/plugin-sdk'
import { initRuntime } from './runtime'
import { stores } from './store'
import css from './styles'
import { registerBaseSurface } from './editorViews'
import { initLocalization } from './localization'
import { setDateSettings } from './engine/dates'
import { displayDateValue } from './cells'

export { default as EditorView, FenceView } from './BaseEditor'
export { FiltersView, viewControlCommand, viewControlRevision } from './editorViews'
export { createCommand, createPreview, createRevision } from './create'
export {
  activeBaseRevision, addItemCommand, addViewCommand, changeViewCommand, copyTableCommand, insertBaseCommand, insertBaseRevision,
  viewActionCommand, viewActionPreview, viewActionRevision, viewInspectCommand
} from './viewActions'

/** `config.json` declares what Valley shows of Bases; the exports above are the views and the command handlers it names. */
export function register(api: ValleyPluginApi): () => Promise<void> {
  const session = initRuntime(api)
  const documents = stores(session)
  initLocalization(api)
  setDateSettings(() => ({ language: api.ui.language(), display: displayDateValue }))
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(style)
  const disposers = [
    registerBaseSurface(session),
    api.runtime.onBeforeUnload(async () => {
      session.assertActive()
      const settled = await Promise.allSettled([session.settle(), ...[...documents.values()].map((store) => store.flush())])
      const failed = settled.find((result) => result.status === 'rejected')
      if (failed?.status === 'rejected') throw failed.reason
    }),
  ]
  return () => {
    const draining = session.dispose()
    disposers.forEach((dispose) => dispose())
    style.remove()
    return draining
  }
}
const plugin: ValleyPluginModule = { register }
export default plugin
