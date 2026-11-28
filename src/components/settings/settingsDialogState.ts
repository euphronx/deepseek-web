import { create } from 'zustand'
import { getApiKey } from '../../services/settings.js'

export type SettingsSection = 'general' | 'models' | 'data'

/** 侧边栏底部、缺 Key 引导与 401 提示都能打开；section 为打开时选中的分组 */
export const useSettingsDialog = create(() => ({
  open: false,
  section: 'general' as SettingsSection,
}))

export const openSettings = (section: SettingsSection) =>
  useSettingsDialog.setState({ open: true, section })

export const closeSettings = () => useSettingsDialog.setState({ open: false })

export const ensureApiKey = () => {
  if (getApiKey()) {
    return true
  }
  openSettings('models')
  return false
}
