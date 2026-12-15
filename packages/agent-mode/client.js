window.__ModuleLoader__.load({
  id: 'dsh-agent-mode',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const DEVECO_PREFIX = 'deveco-'
    const MODEL_SEPARATOR = '\u0000'
    const DEV_MODE_ORDER = ['plan', 'build', 'ask', 'goal']

    const STYLE_TEXT = `
      .dsh-am-cluster { display: inline-flex; align-items: center; gap: 2px; min-width: 0; }
      .dsh-am-chip {
        display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 220px;
        height: 28px; padding: 0 4px 0 8px; border: 0; border-radius: var(--dsw-radius-sm, 6px);
        outline: none; background: transparent; color: var(--dsw-alias-label-secondary);
        font-family: inherit; font-size: 13px; line-height: 20px; font-weight: 500;
        white-space: nowrap; cursor: pointer;
      }
      .dsh-am-chip[aria-expanded="true"],
      .dsh-am-chip:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); }
      .dsh-am-chip:focus-visible {
        box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary, currentColor));
      }
      .dsh-am-chip:disabled { cursor: default; }
      .dsh-am-chipStatic,
      .dsh-am-chip.dsh-am-chipStatic:hover { background: transparent; cursor: default; }
      .dsh-am-modelChip { max-width: 320px; font-weight: 400; }
      .dsh-am-modelChip .dsh-am-icon { display: none; }
      [data-dsh-am-collapse="1"] .dsh-am-modelChip .dsh-am-label,
      [data-dsh-am-collapse="1"] .dsh-am-modelChip .dsh-am-modelEffort,
      [data-dsh-am-collapse="2"] .dsh-am-modelChip .dsh-am-label,
      [data-dsh-am-collapse="2"] .dsh-am-modelChip .dsh-am-modelEffort,
      [data-dsh-am-collapse="3"] .dsh-am-modelChip .dsh-am-label,
      [data-dsh-am-collapse="3"] .dsh-am-modelChip .dsh-am-modelEffort { display: none; }
      [data-dsh-am-collapse="1"] .dsh-am-modelChip .dsh-am-icon,
      [data-dsh-am-collapse="2"] .dsh-am-modelChip .dsh-am-icon,
      [data-dsh-am-collapse="3"] .dsh-am-modelChip .dsh-am-icon { display: inline-block; }
      [data-dsh-am-collapse="2"] .dsh-am-modeLabel,
      [data-dsh-am-collapse="3"] .dsh-am-modeLabel { display: none; }
      [data-dsh-am-collapse="3"] .dsh-am-agentLabel { display: none; }
      .dsh-am-modelEffort {
        flex-shrink: 1000; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        color: var(--dsw-alias-label-caption); font-size: 13px; line-height: 20px;
      }
      .dsh-am-icon { flex: none; color: var(--dsw-alias-label-caption); font-size: 12px; line-height: 1; }
      .dsh-am-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-am-chevron { flex: none; color: var(--dsw-alias-label-caption); }
      .dsh-am-menu {
        position: fixed; z-index: 1100; box-sizing: border-box; display: flex; flex-direction: column;
        min-width: 240px; max-width: min(420px, calc(100vw - 16px)); padding: 4px;
        border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px;
        background: var(--dsw-alias-bg-overlay);
        box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0,0,0,.18));
        color: var(--dsw-alias-label-primary); overflow-y: auto; overscroll-behavior: contain;
      }
      .dsh-am-group {
        padding: 6px 8px 2px; color: var(--dsw-alias-label-caption);
        font-size: 11px; line-height: 16px; font-weight: 600;
      }
      .dsh-am-modelRoot { min-width: 240px; width: 260px; }
      .dsh-am-cell {
        box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: auto;
        min-width: 100%; height: 34px; padding: 0 8px; border: 0; border-radius: 6px;
        background: transparent; color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 13px; line-height: 20px; text-align: left; cursor: pointer; outline: none;
      }
      .dsh-am-cell:hover, .dsh-am-cell:focus-visible {
        background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12));
      }
      .dsh-am-cellLabel { flex: none; white-space: nowrap; }
      .dsh-am-cellValue {
        flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        text-align: right; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption));
      }
      .dsh-am-cellChevron {
        flex: none; width: 12px; height: 12px;
        color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption));
      }
      .dsh-am-item {
        display: flex; align-items: center; gap: 8px; width: 100%;
        padding: 6px 8px; border: 0; border-radius: 6px; background: transparent;
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px;
        text-align: left; cursor: pointer;
      }
      .dsh-am-item:hover,
      .dsh-am-item:focus-visible {
        background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); outline: none;
      }
      .dsh-am-itemMain { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
      .dsh-am-itemName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-am-itemDesc { color: var(--dsw-alias-label-caption); font-size: 12px; line-height: 16px; white-space: normal; }
      .dsh-am-check { flex: none; margin-left: auto; color: var(--dsw-alias-brand-primary); font-size: 12px; }
      .dsh-am-empty {
        padding: 8px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-caption));
        font-size: 12px; line-height: 18px;
      }
      .dsh-am-status {
        max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        color: var(--dsw-alias-state-error-primary); font-size: 11px; line-height: 16px;
      }
      .dsh-am-modelWrap { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
    `

    function Styles() {
      return h('style', null, STYLE_TEXT)
    }

    function Chevron() {
      return h('svg', {
        className: 'dsh-am-chevron', width: 12, height: 12, viewBox: '0 0 16 16',
        'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      }, h('path', { d: 'M4 6.5 8 10l4-3.5' }))
    }

    function ChevronRight() {
      return h('svg', {
        className: 'dsh-am-cellChevron', width: 12, height: 12, viewBox: '0 0 16 16',
        'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      }, h('path', { d: 'M6 4l4 4-4 4' }))
    }

    function errorMessage(error) {
      if (error && typeof error.message === 'string') return error.message
      return String(error)
    }

    function modelKey(provider, model) {
      return `${provider}${MODEL_SEPARATOR}${model}`
    }

    function splitModelKey(value) {
      const separator = value.indexOf(MODEL_SEPARATOR)
      if (separator < 0) return undefined
      return { provider: value.slice(0, separator), model: value.slice(separator + 1) }
    }

    function devModeRank(mode) {
      const rank = DEV_MODE_ORDER.indexOf(mode)
      return rank < 0 ? 99 : rank
    }

    function devModesOf(groups) {
      return groups.map((group) => {
        const mode = typeof group.id === 'string' && group.id.startsWith(DEVECO_PREFIX)
          ? group.id.slice(DEVECO_PREFIX.length)
          : group.id
        const display = typeof group.name === 'string' && group.name.includes('·')
          ? group.name.split('·').pop().trim()
          : (group.name || mode)
        return { id: group.id, mode, label: display || mode, group }
      }).sort((left, right) => devModeRank(left.mode) - devModeRank(right.mode))
    }

    function modelProviderGroup(group, model) {
      if (typeof model.provider === 'string' && model.provider.length > 0 && model.provider !== group.id) {
        return model.provider
      }
      if (typeof group.id === 'string' && group.id.startsWith(DEVECO_PREFIX)
        && typeof model.id === 'string' && model.id.includes('/')) {
        return model.id.slice(0, model.id.indexOf('/'))
      }
      return group.name || group.id
    }

    function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }

    function normalizedToken(value) {
      return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '')
    }

    function stripProviderPrefix(text, provider) {
      if (typeof text !== 'string') return text
      if (typeof provider !== 'string' || provider.length === 0) return text
      const providerPattern = provider.split(/[-_\s]+/).filter(Boolean)
        .map(escapeRegExp)
        .join('[-_\\s]*')
      const patterns = [
        new RegExp(`^${providerPattern}\\s*[/:·]\\s*`, 'i'),
        new RegExp(`^\\[${providerPattern}\\]\\s*`, 'i'),
        new RegExp(`^\\(${providerPattern}\\)\\s*`, 'i'),
        new RegExp(`^${providerPattern}\\s+`, 'i'),
      ]
      for (const pattern of patterns) {
        const next = text.replace(pattern, '')
        if (next !== text) return next.trim()
      }
      for (const delimiter of ['/', ':', '·']) {
        const index = text.indexOf(delimiter)
        if (index <= 0) continue
        if (normalizedToken(text.slice(0, index)) === normalizedToken(provider)) {
          return text.slice(index + 1).trim()
        }
      }
      return text
    }

    function modelDisplayName(group, model) {
      const provider = modelProviderGroup(group, model)
      const raw = model.name || model.id
      const stripped = stripProviderPrefix(raw, provider)
      if (stripped !== raw) return stripped
      if (typeof group.id === 'string' && group.id.startsWith(DEVECO_PREFIX) && typeof raw === 'string') {
        const prefixed = raw.match(/^[^/:·]+\s*[/:·]\s*(.+)$/)
        if (prefixed) return prefixed[1].trim()
      }
      return raw
    }

    function currentModelLabel(groups, current) {
      if (!current) return 'Model'
      const group = groups.find((candidate) => candidate.id === current.provider)
      const model = group?.models?.find((candidate) => candidate.id === current.model)
      if (model) return modelDisplayName(group, model)
      const raw = current.model || 'Model'
      const slash = raw.indexOf('/')
      return slash > 0 ? raw.slice(slash + 1) : raw
    }

    function findNativeTarget(nativeGroups, current, remembered) {
      const valid = (selection) => selection !== undefined
        && nativeGroups.some((group) => group.id === selection.provider
          && (group.models ?? []).some((model) => model.id === selection.model))
      if (current && !String(current.provider).startsWith(DEVECO_PREFIX) && valid(current)) return current
      if (valid(remembered)) return remembered
      for (const group of nativeGroups) {
        const first = (group.models ?? [])[0]
        if (first !== undefined) return { provider: group.id, model: first.id }
      }
      return undefined
    }

    function devTargetModel(group, current) {
      const models = group?.models ?? []
      if (current && models.some((model) => model.id === current.model)) return current.model
      const fallback = models.find((model) => model.id === '__deveco_current__')
      return fallback?.id ?? models[0]?.id
    }

    function buildModelSelection(groups, provider, model, preferredEffort) {
      const group = groups.find((candidate) => candidate.id === provider)
      const definition = group?.models?.find((candidate) => candidate.id === model)
      const efforts = definition?.reasoning?.efforts ?? []
      const effort = preferredEffort !== undefined && efforts.some((entry) => entry.id === preferredEffort)
        ? preferredEffort
        : definition?.reasoning?.defaultEffort
      return {
        provider,
        model,
        ...(effort === undefined ? {} : { reasoningEffort: effort }),
      }
    }

    async function selectDirectoryModel(directory, provider, model) {
      await selectDirectorySelection(directory, { provider, model })
    }

    async function selectDirectorySelection(directory, selection) {
      if (!directory) throw new Error('Model selection is unavailable')
      const result = await directory.select(selection)
      if (result && result.ok === false) {
        throw new Error(result.error?.message || 'Model selection failed')
      }
    }

    function useSessionView(sessionId, face) {
      const [modelState, setModelState] = useState(null)
      const [presets, setPresets] = useState([])
      const [sessionPreset, setSessionPreset] = useState('')
      const [started, setStarted] = useState(false)
      const directoryRef = useRef(null)

      useEffect(() => {
        let alive = true
        let unsubscribeModel
        let unsubscribeSessions
        setModelState(null)
        setPresets([])
        setSessionPreset('')
        setStarted(false)
        if (!sessionId || !face) return undefined

        const directory = face.directory(sessionId)
        directoryRef.current = directory
        if (directory) {
          try {
            setModelState(directory.store.getSnapshot())
            unsubscribeModel = directory.store.subscribe(() => {
              if (alive) setModelState(directory.store.getSnapshot())
            })
            directory.load().catch(() => {})
          } catch {
            // The Agent and Mode chips still render without a catalog.
          }
        }

        face.loadPresets().then((list) => {
          if (alive) setPresets(list)
        }).catch(() => {})
        face.currentPreset(sessionId).then((id) => {
          if (alive) setSessionPreset(id || '')
        }).catch(() => {})
        if (alive) setStarted(face.started(sessionId))
        unsubscribeSessions = face.subscribeSessions(() => {
          if (!alive) return
          const id = face.recordedPreset(sessionId)
          if (id) setSessionPreset(id)
          setStarted(face.started(sessionId))
        })

        return () => {
          alive = false
          if (unsubscribeModel) unsubscribeModel()
          if (unsubscribeSessions) unsubscribeSessions()
        }
      }, [sessionId, face])

      return { modelState, presets, sessionPreset, started, directoryRef, setSessionPreset }
    }

    function deriveView(view) {
      const groups = view.modelState?.groups ?? []
      const current = view.modelState?.current ?? null
      const devGroups = groups.filter((group) => typeof group.id === 'string' && group.id.startsWith(DEVECO_PREFIX))
      const nativeGroups = groups.filter((group) => !(typeof group.id === 'string' && group.id.startsWith(DEVECO_PREFIX)))
      const isDev = typeof current?.provider === 'string' && current.provider.startsWith(DEVECO_PREFIX)
      const defaultDshPreset = view.presets.find((preset) => preset.isDefault)?.id ?? view.presets[0]?.id ?? ''
      const currentDshPreset = view.sessionPreset || defaultDshPreset
      return {
        groups,
        current,
        devGroups,
        nativeGroups,
        isDev,
        currentDshPreset,
        devModes: devModesOf(devGroups),
        started: view.started,
      }
    }

    function renderMenuOptions(options, selectedId, onSelect) {
      const nodes = []
      let lastGroup
      for (let index = 0; index < options.length; index += 1) {
        const option = options[index]
        if (option.group && option.group !== lastGroup) {
          lastGroup = option.group
          nodes.push(h('div', { key: `group-${index}`, className: 'dsh-am-group' }, option.group))
        }
        const checked = option.selected === true || option.id === selectedId
        nodes.push(h('button', {
          key: option.id,
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': checked,
          className: 'dsh-am-item',
          onClick: () => onSelect(option.id),
        }, h('span', { className: 'dsh-am-itemMain' },
          h('span', { className: 'dsh-am-itemName' }, option.label),
          option.description ? h('span', { className: 'dsh-am-itemDesc' }, option.description) : null),
        checked ? h('span', { className: 'dsh-am-check', 'aria-hidden': true }, '✓') : null))
      }
      return nodes
    }

    function ChipMenu(props) {
      const {
        Portal, glyph, label, title, disabled, locked, options, selectedId, onSelect, model, labelClass,
      } = props
      const [open, setOpen] = useState(false)
      const [rect, setRect] = useState(null)
      const triggerRef = useRef(null)
      const menuRef = useRef(null)

      useEffect(() => {
        if (!open) return undefined
        const closeOutside = (event) => {
          if (triggerRef.current?.contains(event.target) === true) return
          if (menuRef.current?.contains(event.target) === true) return
          setOpen(false)
        }
        const closeKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        const closeViewport = (event) => {
          // A scroll inside the menu is how a long model list is navigated;
          // only scrolls of the page behind the popover close it.
          if (menuRef.current?.contains(event.target) === true) return
          setOpen(false)
        }
        document.addEventListener('pointerdown', closeOutside)
        document.addEventListener('mousedown', closeOutside)
        document.addEventListener('keydown', closeKey)
        window.addEventListener('resize', closeViewport)
        window.addEventListener('scroll', closeViewport, true)
        return () => {
          document.removeEventListener('pointerdown', closeOutside)
          document.removeEventListener('mousedown', closeOutside)
          document.removeEventListener('keydown', closeKey)
          window.removeEventListener('resize', closeViewport)
          window.removeEventListener('scroll', closeViewport, true)
        }
      }, [open])

      const toggle = () => {
        if (disabled) return
        if (open) {
          setOpen(false)
          return
        }
        const next = triggerRef.current?.getBoundingClientRect()
        if (!next) return
        setRect({ left: next.left, top: next.top })
        setOpen(true)
      }

      const choose = (id) => {
        setOpen(false)
        void onSelect(id)
      }

      const width = 320
      const left = rect === null ? 8 : Math.max(8, Math.min(rect.left, (window.innerWidth || 0) - width - 8))
      const bottom = rect === null ? 8 : Math.max(8, (window.innerHeight || 0) - rect.top + 6)
      const maxHeight = rect === null ? 260 : Math.max(80, Math.min(360, rect.top - 12))

      const menu = open && rect !== null
        ? h(Portal, null, h('div', {
          ref: menuRef,
          className: 'dsh-am-menu',
          role: 'menu',
          style: { left, bottom, maxHeight },
        }, options.length > 0
          ? renderMenuOptions(options, selectedId, choose)
          : h('div', { className: 'dsh-am-empty' }, 'No options')))
        : null

      if (disabled || locked) {
        return h('span', {
          className: model ? 'dsh-am-chip dsh-am-modelChip dsh-am-chipStatic' : 'dsh-am-chip dsh-am-chipStatic',
          'aria-disabled': true,
          'aria-label': label,
          title: title || label,
        }, h('span', { className: 'dsh-am-icon', 'aria-hidden': true }, glyph),
        h('span', { className: labelClass ? `dsh-am-label ${labelClass}` : 'dsh-am-label' }, label))
      }

      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: model ? 'dsh-am-chip dsh-am-modelChip' : 'dsh-am-chip',
          disabled,
          'aria-label': label,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          title: title || label,
          onClick: toggle,
        }, h('span', { className: 'dsh-am-icon', 'aria-hidden': true }, glyph),
        h('span', { className: labelClass ? `dsh-am-label ${labelClass}` : 'dsh-am-label' }, label),
        h(Chevron)),
        menu)
    }

    function CollapseCluster({ children }) {
      const ref = useRef(null)

      useEffect(() => {
        const cluster = ref.current
        if (!cluster) return undefined
        let row = cluster.parentElement
        while (row) {
          const style = getComputedStyle(row)
          if (style.display === 'flex' && style.flexWrap === 'wrap') break
          row = row.parentElement
        }
        if (!row) return undefined

        let frame
        let disposed = false
        const measure = () => {
          if (disposed) return
          const style = getComputedStyle(row)
          const available = row.getBoundingClientRect().width
            - parseFloat(style.paddingLeft)
            - parseFloat(style.paddingRight)
          if (!Number.isFinite(available) || available <= 0) return
          const gap = parseFloat(style.columnGap) || 0
          let chosen = 3
          for (let stage = 0; stage <= 3; stage += 1) {
            row.setAttribute('data-dsh-am-collapse', String(stage))
            const children = Array.from(row.children)
              .filter((child) => child.getBoundingClientRect().width > 0)
            const needed = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0)
              + Math.max(0, children.length - 1) * gap
            if (needed <= available + 0.5) {
              chosen = stage
              break
            }
          }
          row.setAttribute('data-dsh-am-collapse', String(chosen))
        }
        const schedule = () => {
          if (frame !== undefined) return
          frame = requestAnimationFrame(() => {
            frame = undefined
            measure()
          })
        }
        const resize = new ResizeObserver(schedule)
        resize.observe(row)
        for (const child of row.children) resize.observe(child)
        const mutation = new MutationObserver(() => {
          for (const child of row.children) resize.observe(child)
          schedule()
        })
        mutation.observe(row, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['hidden'],
        })
        measure()
        return () => {
          disposed = true
          if (frame !== undefined) cancelAnimationFrame(frame)
          resize.disconnect()
          mutation.disconnect()
          row.removeAttribute('data-dsh-am-collapse')
        }
      }, [])

      return h('div', { ref, className: 'dsh-am-cluster' }, children)
    }

    function AgentModeControl(props) {
      const { sessionId, face, useDocumentPortal } = props
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : React.Fragment
      const view = useSessionView(sessionId, face)
      const data = deriveView(view)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const memory = useRef({ dsh: undefined, deveco: undefined })

      useEffect(() => {
        if (!data.current) return
        memory.current[data.isDev ? 'deveco' : 'dsh'] = {
          provider: data.current.provider,
          model: data.current.model,
          ...(data.current.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: data.current.reasoningEffort }),
        }
      }, [data.current?.provider, data.current?.model, data.current?.reasoningEffort, data.isDev])

      if (!sessionId || !face) return null
      if (!view.modelState && view.presets.length === 0) return null

      const directory = view.directoryRef.current ?? face.directory(sessionId)
      const agentId = data.isDev ? 'deveco' : 'dsh'
      const agentLabel = data.isDev ? 'DevEco Code' : 'DSH'
      const agentOptions = [
        { id: 'dsh', label: 'DSH' },
        { id: 'deveco', label: 'DevEco Code' },
      ]

      const modeOptions = data.isDev
        ? data.devModes.map((mode) => ({ id: mode.id, label: mode.label }))
        : view.presets.map((preset) => ({
          id: preset.id,
          label: preset.name || preset.id,
          description: preset.description,
        }))
      const modeId = data.isDev ? data.current?.provider : data.currentDshPreset
      const selectedMode = modeOptions.find((option) => option.id === modeId)
      const modeLabel = selectedMode?.label
        || (data.isDev ? 'Mode' : data.currentDshPreset || 'Preset')

      const agentLocked = data.started
      const modeLocked = data.started && !data.isDev

      async function run(action) {
        setBusy(true)
        setError('')
        try {
          await action()
        } catch (reason) {
          setError(errorMessage(reason))
        } finally {
          setBusy(false)
        }
      }

      function chooseAgent(id) {
        if (busy || agentLocked || id === agentId) return
        void run(async () => {
          if (id === 'deveco') {
            const remembered = memory.current.deveco
            const target = data.devModes.find((mode) => mode.id === remembered?.provider)
              ?? data.devModes.find((mode) => mode.mode === 'plan')
              ?? data.devModes[0]
            if (!target) throw new Error('No DevEco mode is available')
            const model = (remembered && target.group.models?.some((entry) => entry.id === remembered.model))
              ? remembered.model
              : devTargetModel(target.group, data.current)
            if (!model) throw new Error('No DevEco model is available')
            await selectDirectorySelection(
              directory,
              buildModelSelection(data.groups, target.id, model, remembered?.reasoningEffort),
            )
            return
          }
          const remembered = memory.current.dsh
          const target = findNativeTarget(data.nativeGroups, data.current, remembered)
          if (!target) throw new Error('No native DSH model is available')
          await selectDirectorySelection(
            directory,
            buildModelSelection(data.groups, target.provider, target.model, remembered?.reasoningEffort),
          )
        })
      }

      function chooseMode(id) {
        if (busy || modeLocked || id === modeId) return
        void run(async () => {
          if (data.isDev) {
            const target = data.devModes.find((mode) => mode.id === id)
            if (!target) throw new Error('No DevEco mode is available')
            const remembered = memory.current.deveco
            const model = (data.current
              && target.group.models?.some((entry) => entry.id === data.current.model))
              ? data.current.model
              : devTargetModel(target.group, data.current)
            if (!model) throw new Error('No DevEco model is available')
            await selectDirectorySelection(
              directory,
              buildModelSelection(data.groups, target.id, model, remembered?.reasoningEffort),
            )
            return
          }
          const presetError = await face.selectPreset(sessionId, id)
          if (presetError) throw new Error(presetError)
          view.setSessionPreset(id)
        })
      }

      return h(React.Fragment, null,
        h(Styles),
        h(CollapseCluster, null,
          h(ChipMenu, {
            Portal,
            glyph: '◎',
            label: agentLabel,
            labelClass: 'dsh-am-agentLabel',
            title: 'Agent',
            disabled: busy || agentLocked,
            locked: agentLocked,
            options: agentOptions,
            selectedId: agentId,
            onSelect: chooseAgent,
          }),
          h(ChipMenu, {
            Portal,
            glyph: '◈',
            label: modeLabel,
            labelClass: 'dsh-am-modeLabel',
            title: data.isDev ? 'DevEco mode' : 'DSH preset',
            disabled: busy || modeLocked,
            locked: modeLocked,
            options: modeOptions,
            selectedId: modeId,
            onSelect: chooseMode,
          }),
          error ? h('span', { className: 'dsh-am-status', role: 'status', title: error }, error) : null))
    }

    function ModelPicker(props) {
      const {
        Portal,
        disabled,
        locked,
        modelLabel,
        effortLabel,
        hasEffort,
        modelOptions,
        effortOptions,
        selectedModelId,
        onSelectModel,
        onSelectEffort,
      } = props
      const [open, setOpen] = useState(false)
      const [pane, setPane] = useState('root')
      const [rect, setRect] = useState(null)
      const triggerRef = useRef(null)
      const menuRef = useRef(null)

      useEffect(() => {
        if (!open) return undefined
        const closeOutside = (event) => {
          if (triggerRef.current?.contains(event.target) === true) return
          if (menuRef.current?.contains(event.target) === true) return
          setOpen(false)
          setPane('root')
        }
        const closeKey = (event) => {
          if (event.key !== 'Escape') return
          if (pane !== 'root') {
            setPane('root')
            return
          }
          setOpen(false)
        }
        const closeViewport = (event) => {
          if (menuRef.current?.contains(event.target) === true) return
          setOpen(false)
          setPane('root')
        }
        document.addEventListener('pointerdown', closeOutside)
        document.addEventListener('mousedown', closeOutside)
        document.addEventListener('keydown', closeKey)
        window.addEventListener('resize', closeViewport)
        window.addEventListener('scroll', closeViewport, true)
        return () => {
          document.removeEventListener('pointerdown', closeOutside)
          document.removeEventListener('mousedown', closeOutside)
          document.removeEventListener('keydown', closeKey)
          window.removeEventListener('resize', closeViewport)
          window.removeEventListener('scroll', closeViewport, true)
        }
      }, [open, pane])

      const close = () => {
        setOpen(false)
        setPane('root')
      }

      const toggle = () => {
        if (disabled || locked) return
        if (open) {
          close()
          return
        }
        const next = triggerRef.current?.getBoundingClientRect()
        if (!next) return
        setRect({ left: next.left, top: next.top })
        setPane('root')
        setOpen(true)
      }

      const chooseModel = (id) => {
        close()
        void onSelectModel(id)
      }

      const chooseEffort = (id) => {
        close()
        void onSelectEffort(id)
      }

      const title = effortLabel.length > 0 ? `${modelLabel} · ${effortLabel}` : modelLabel

      if (disabled || locked) {
        return h('span', {
          className: 'dsh-am-chip dsh-am-modelChip dsh-am-chipStatic',
          'aria-disabled': true,
          'aria-label': title,
          title,
        }, h('span', { className: 'dsh-am-icon', 'aria-hidden': true }, '✦'),
        h('span', { className: 'dsh-am-label' }, modelLabel),
        hasEffort ? h('span', { className: 'dsh-am-modelEffort' }, effortLabel) : null)
      }

      const width = 320
      const left = rect === null ? 8 : Math.max(8, Math.min(rect.left, (window.innerWidth || 0) - width - 8))
      const bottom = rect === null ? 8 : Math.max(8, (window.innerHeight || 0) - rect.top + 6)
      const maxHeight = rect === null ? 260 : Math.max(80, Math.min(360, rect.top - 12))

      let menuContent
      if (pane === 'root') {
        menuContent = [
          h('button', {
            key: 'model',
            type: 'button',
            role: 'menuitem',
            className: 'dsh-am-cell',
            onClick: () => setPane('model'),
          }, h('span', { className: 'dsh-am-cellLabel' }, 'Model'),
          h('span', { className: 'dsh-am-cellValue' }, modelLabel),
          h(ChevronRight)),
          hasEffort
            ? h('button', {
              key: 'effort',
              type: 'button',
              role: 'menuitem',
              className: 'dsh-am-cell',
              onClick: () => setPane('effort'),
            }, h('span', { className: 'dsh-am-cellLabel' }, 'Effort'),
            h('span', { className: 'dsh-am-cellValue' }, effortLabel),
            h(ChevronRight))
            : null,
        ]
      } else if (pane === 'model') {
        menuContent = modelOptions.length > 0
          ? renderMenuOptions(modelOptions, selectedModelId, chooseModel)
          : h('div', { className: 'dsh-am-empty' }, 'No models available')
      } else {
        menuContent = effortOptions.length > 0
          ? renderMenuOptions(effortOptions, '__none__', chooseEffort)
          : h('div', { className: 'dsh-am-empty' }, 'This model provides no reasoning effort levels')
      }

      const menu = open && rect !== null
        ? h(Portal, null, h('div', {
          ref: menuRef,
          className: pane === 'root' ? 'dsh-am-menu dsh-am-modelRoot' : 'dsh-am-menu',
          role: 'menu',
          style: { left, bottom, maxHeight },
        }, menuContent))
        : null

      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'dsh-am-chip dsh-am-modelChip',
          'aria-label': title,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          title,
          onClick: toggle,
        }, h('span', { className: 'dsh-am-icon', 'aria-hidden': true }, '✦'),
        h('span', { className: 'dsh-am-label' }, modelLabel),
        hasEffort ? h('span', { className: 'dsh-am-modelEffort' }, effortLabel) : null,
        h(Chevron)),
        menu)
    }

    function AgentModelControl(props) {
      const { sessionId, face, useDocumentPortal, locked } = props
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : React.Fragment
      const view = useSessionView(sessionId, face)
      const data = deriveView(view)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      if (!sessionId || !face) return null

      const directory = view.directoryRef.current ?? face.directory(sessionId)
      const options = []
      if (data.isDev) {
        const group = data.devGroups.find((candidate) => candidate.id === data.current?.provider)
        if (group) {
          for (const model of group.models ?? []) {
            options.push({
              id: modelKey(group.id, model.id),
              label: modelDisplayName(group, model),
              description: model.description,
              group: modelProviderGroup(group, model),
            })
          }
        }
      } else {
        for (const group of data.nativeGroups) {
          for (const model of group.models ?? []) {
            options.push({
              id: modelKey(group.id, model.id),
              label: modelDisplayName(group, model),
              description: model.description,
              group: modelProviderGroup(group, model),
            })
          }
        }
      }

      const groupOrder = new Map()
      for (const option of options) {
        if (!groupOrder.has(option.group)) groupOrder.set(option.group, groupOrder.size)
      }
      options.sort((left, right) => groupOrder.get(left.group) - groupOrder.get(right.group))

      const currentGroup = data.groups.find((group) => group.id === data.current?.provider)
      const currentModel = currentGroup?.models?.find((model) => model.id === data.current?.model)
      const reasoning = currentModel?.reasoning
      const currentEffort = data.current?.reasoningEffort ?? reasoning?.defaultEffort
      const hasEffort = reasoning !== undefined && reasoning.efforts.length > 0
      const effortOptions = []
      if (hasEffort) {
        if (reasoning.defaultEffort === undefined) {
          effortOptions.push({
            id: '__default__',
            label: 'Default',
            selected: currentEffort === undefined,
          })
        }
        for (const effort of reasoning.efforts) {
          effortOptions.push({
            id: effort.id,
            label: effort.name || effort.id,
            description: effort.description,
            selected: currentEffort === effort.id,
          })
        }
      }

      const selectedId = data.current ? modelKey(data.current.provider, data.current.model) : ''
      const baseLabel = currentModelLabel(data.groups, data.current)
      const effortName = reasoning?.efforts.find((effort) => effort.id === currentEffort)?.name
      const effortLabel = !hasEffort
        ? ''
        : (effortName ?? (currentEffort === undefined ? 'Default' : currentEffort))

      async function chooseModel(id) {
        if (busy || id === selectedId) return
        setBusy(true)
        setError('')
        try {
          const selection = splitModelKey(id)
          if (!selection) return
          const nextSelection = buildModelSelection(
            data.groups,
            selection.provider,
            selection.model,
            currentEffort,
          )
          await selectDirectorySelection(directory, nextSelection)
        } catch (reason) {
          setError(errorMessage(reason))
        } finally {
          setBusy(false)
        }
      }

      async function chooseEffort(id) {
        if (busy || !data.current) return
        const targetEffort = id === '__default__' ? undefined : id
        if (targetEffort === currentEffort) return
        setBusy(true)
        setError('')
        try {
          const selection = {
            provider: data.current.provider,
            model: data.current.model,
          }
          if (targetEffort !== undefined) selection.reasoningEffort = targetEffort
          await selectDirectorySelection(directory, selection)
        } catch (reason) {
          setError(errorMessage(reason))
        } finally {
          setBusy(false)
        }
      }

      const pickerDisabled = busy || locked === true || (options.length === 0 && effortOptions.length === 0)

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'dsh-am-modelWrap' },
          h(ModelPicker, {
            Portal,
            disabled: pickerDisabled,
            locked: locked === true || (options.length === 0 && effortOptions.length === 0),
            modelLabel: baseLabel,
            effortLabel,
            hasEffort,
            modelOptions: options,
            effortOptions,
            selectedModelId: selectedId,
            onSelectModel: chooseModel,
            onSelectEffort: chooseEffort,
          }),
          error ? h('span', { className: 'dsh-am-status', role: 'status', title: error }, error) : null))
    }

    function HideShippedPreset() {
      return null
    }

    return {
      inject: ['slots', 'sessions', 'remote', 'remote.agentPresets', 'modelDirectories'],
      apply(ctx) {
        const face = {
          directory(sessionId) {
            try {
              return ctx.modelDirectories.directoryFor(sessionId)
            } catch {
              return undefined
            }
          },
          async loadPresets() {
            try {
              const result = await ctx.remote.agentPresets.list()
              if (result && result.ok === false) return []
              return (result?.value?.presets ?? []).filter((preset) => preset.broken === undefined)
            } catch {
              return []
            }
          },
          async currentPreset(sessionId) {
            try {
              const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
              const recorded = summary?.projectionValues?.agentPreset
              if (typeof recorded === 'string' && recorded) return recorded
              const result = await ctx.remote.agentPresets.composed(sessionId)
              return result && result.ok && typeof result.value === 'string' ? result.value : ''
            } catch {
              return ''
            }
          },
          recordedPreset(sessionId) {
            try {
              const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
              const recorded = summary?.projectionValues?.agentPreset
              return typeof recorded === 'string' ? recorded : ''
            } catch {
              return ''
            }
          },
          started(sessionId) {
            try {
              const summary = ctx.sessions.list.getSnapshot().byId[sessionId]
              const metadata = summary?.projectionValues?.sessionListMetadata
              if (metadata !== null && typeof metadata === 'object' && typeof metadata.blank === 'boolean') {
                return metadata.blank === false
              }
              return summary?.blank === false
            } catch {
              return false
            }
          },
          subscribeSessions(listener) {
            try {
              return ctx.sessions.list.subscribe(listener)
            } catch {
              return () => {}
            }
          },
          async selectPreset(sessionId, presetId) {
            try {
              const result = await ctx.remote.agentPresets.select(sessionId, presetId)
              if (result && result.ok === false) return result.error?.message || 'Preset selection failed'
              return undefined
            } catch (reason) {
              return errorMessage(reason)
            }
          },
        }

        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'agent-preset',
          priority: -1,
          inject: () => ({}),
        }, HideShippedPreset))

        ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'agent-mode',
          order: 10,
          inject: () => ({ face }),
        }, AgentModeControl))

        try {
          ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
            name: 'conversation.input.model',
            priority: -1,
            inject: () => ({ face }),
          }, AgentModelControl))
        } catch (error) {
          console.error('dsh-agent-mode: model seat registration failed', error)
        }

        try {
          ctx.slots.inject('conversation.hero.agentPreset', () => ctx.slots.register({
            name: 'conversation.hero.agentPreset',
            priority: -1,
            inject: () => ({}),
          }, HideShippedPreset))
        } catch (error) {
          console.error('dsh-agent-mode: hero preset override failed', error)
        }

        try {
          ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
            name: 'conversation.session.header.actions',
            id: 'agent-preset',
            priority: -1,
            inject: () => ({}),
          }, HideShippedPreset))
        } catch (error) {
          console.error('dsh-agent-mode: header preset override failed', error)
        }
      },
    }
  },
})
