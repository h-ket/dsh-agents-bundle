window.__ModuleLoader__.load({
  id: 'dsh-agent-mode',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const MODEL_SEPARATOR = '\u0000'
    const NATIVE_AGENT_ID = 'dsh-native'
    const AGENT_CATALOG_CHANNEL = '/dsh-agents'
    const AGENT_LOCALE_NAMESPACE = 'dsh-agent-mode'
    const EMPTY_CATALOG = { status: 'idle', agents: [], error: '', errorCode: '' }

    const AGENT_LOCALE_EN = {
      nav: 'Agents',
      title: 'Agents',
      intro: 'Manage agents. Installed agent packages and locally added agents appear here.',
      guideTitle: 'Get started',
      guideHide: 'Hide guide',
      quickStart: 'Quick start',
      hostNotReady: 'DSH Agents Host is not loaded. Fully quit and restart DSH, then retry.',
      guideHostReady: 'Host connection is ready.',
      guideHostPending: 'Checking the Host connection…',
      guideStepHost: 'DSH Agents Host is loaded',
      guideStepAgents: 'An Agent is available',
      guideAgentsReady: 'Available agents: {count}.',
      guideAgentsPending: 'Add an ACP Agent to continue.',
      guideStepTest: 'Test the connection',
      guideTestDone: 'Connection tested: {name}',
      guideTestPending: 'Click Test connection on any Agent below.',
      guideStepStart: 'Start using it',
      guideStartHint: 'Open a new chat, choose the Agent in the composer, pick Mode and Model, then send a message. Setup is complete after the first reply.',
      startChat: 'New chat',
      startChatUnavailable: 'Use the sidebar New chat button to start a conversation.',
      add: 'Add agent',
      refresh: 'Refresh',
      restoreDefaults: 'Restore package defaults',
      restoreDefaultsHint: 'Re-add deleted package-default Agents. Existing Agents are unchanged.',
      restoringDefaults: 'Restoring…',
      restoreDefaultsDone: 'Restored {count} package-default Agents.',
      restoreDefaultsNone: 'No package-default Agents needed restoration.',
      resetDefault: 'Reset to default',
      resetDefaultConfirm: 'Restore "{name}" to its package default definition? Local edits to this Agent will be lost and active sessions may be interrupted.',
      resetDefaultDone: 'Restored {name} to its package default.',
      loading: 'Loading agents…',
      loadFailed: 'Failed to load agents.',
      loadError: 'Failed to load agents: {message}',
      retry: 'Retry',
      edit: 'Edit',
      remove: 'Remove',
      noAgents: 'No agents are installed or added yet.',
      modeCount: '{count} modes',
      back: 'Agents',
      formAddTitle: 'Add agent',
      formEditTitle: 'Edit agent',
      formId: 'Agent ID',
      formName: 'Name',
      formDescription: 'Description',
      formProtocol: 'Protocol',
      formCommand: 'Command',
      formArgs: 'Arguments (one per line)',
      formCwd: 'Working directory',
      formEnv: 'Environment variables',
      formEnvHint: 'One NAME=value per line. Values are stored in this Agent definition; do not put secrets here — use the secret references below.',
      formEnvInvalid: 'Use one NAME=value per line; names cannot be empty, contain spaces, or repeat.',
      formEnvPlaceholder: 'KEY=value',
      formSecretEnv: 'Secret environment references',
      formSecretEnvHint: 'One NAME=REF per line. Each REF names a DSH credential resolved at launch and reconnect; only the reference name is stored here, never the secret value.',
      formSecretEnvInvalid: 'Use one NAME=REF per line with valid identifiers; secret variables must not reuse a plain environment variable name.',
      formSecretEnvPlaceholder: 'NAME=CREDENTIAL_REF',
      formShell: 'System shell',
      formShellHint: 'Auto uses the system shell on Windows (needed for .cmd scripts) and launches directly elsewhere.',
      formShellAuto: 'Auto (platform default)',
      formShellOn: 'On',
      formShellOff: 'Off',
      formToolBridge: 'DSH tool bridge',
      formToolBridgeHint: 'Off by default. "Skills (read-only MCP)" gives this Agent a session-scoped bridge to list and load DSH skills. "Skills + Goal (read-only MCP)" also exposes the current DSH goal. Restarting the Agent closes its bridges.',
      formToolBridgeOff: 'Off',
      formToolBridgeSkills: 'Skills (read-only MCP)',
      formToolBridgeContext: 'Skills + Goal (read-only MCP)',
      formModes: 'Modes',
      formNoModes: 'No modes discovered yet.',
      formModesHint: 'Test connection discovers modes. Saving without a test probes the agent automatically.',
      formRequired: 'Name and command are required.',
      test: 'Test connection',
      testing: 'Testing…',
      cancelTest: 'Cancel test',
      testTimeout: 'Connection test timed out.',
      testCancelled: 'Connection test cancelled.',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      testSuccess: 'Connection OK: {modeCount} modes, {modelCount} models.',
      saved: 'Agent saved.',
      savedWithActivationError: 'Saved, but activation could not be confirmed. Test the connection or restart DSH.',
      removed: 'Agent removed.',
      removeConfirm: 'Remove agent "{name}"? Existing sessions using its providers may stop working.',
      saveRestartConfirm: 'Save changes to "{name}"? Its runtime will restart and active sessions using it may be interrupted.',
      footerNote: 'Only ACP-capable agents are supported in this version.',
      labelAgent: 'Agent',
      labelMode: 'Mode',
      labelModel: 'Model',
      labelEffort: 'Effort',
      labelDshPreset: 'DSH preset',
      labelPreset: 'Preset',
      labelDefaultEffort: 'Default',
      labelNoModels: 'No models available',
      labelNoReasoning: 'This model provides no reasoning effort levels',
      nativeDescription: 'Native DSH models and presets',
      errorInvalidAgent: 'Agent configuration is invalid. Check the fields and try again.',
      errorInvalidBackend: 'The selected Agent backend is unavailable.',
      errorInvalidConfig: 'Agent configuration is invalid.',
      errorUnknownAgent: 'This Agent no longer exists. Refresh and try again.',
      errorUnsupportedProtocol: 'Only ACP Agents are supported.',
      errorPermissionDenied: 'Access denied. Restart DSH and try again from its own window.',
      errorUnknownEndpoint: 'The Agents Host is out of date. Fully quit and restart DSH.',
      errorInternal: 'The Agents Host could not complete the request.',
      errorRequestFailed: 'The request could not be completed. Check the Host connection and try again.',
      errorAgentUnavailable: 'This Agent is unavailable. Check its configuration and test the connection.',
    }

    const AGENT_LOCALE_ZH = {
      nav: 'Agent 管理',
      title: 'Agent 管理',
      intro: '管理 Agent。已安装的 Agent 包和本地添加的 Agent 会出现在这里。',
      guideTitle: '开始使用',
      guideHide: '收起引导',
      quickStart: '快速开始',
      hostNotReady: 'DSH Agents 的 Host 尚未加载。请完整退出并重启 DSH，然后重试。',
      guideHostReady: 'Host 连接已就绪。',
      guideHostPending: '正在检查 Host 连接…',
      guideStepHost: 'DSH Agents Host 已加载',
      guideStepAgents: '已有可用 Agent',
      guideAgentsReady: '可用 Agent：{count} 个。',
      guideAgentsPending: '请添加一个 ACP Agent 后继续。',
      guideStepTest: '测试连接',
      guideTestDone: '已测试连接：{name}',
      guideTestPending: '点击下方任一 Agent 的“测试连接”。',
      guideStepStart: '开始使用',
      guideStartHint: '打开新会话，在 composer 中选择 Agent、Mode 和 Model，然后发送消息。收到第一条回复即完成初始化。',
      startChat: '新建会话',
      startChatUnavailable: '请使用侧边栏的“新建会话”按钮开始对话。',
      add: '添加 Agent',
      refresh: '刷新',
      restoreDefaults: '恢复包默认 Agent',
      restoreDefaultsHint: '重新添加已删除的包默认 Agent；现有 Agent 保持不变。',
      restoringDefaults: '正在恢复…',
      restoreDefaultsDone: '已恢复 {count} 个包默认 Agent。',
      restoreDefaultsNone: '没有需要恢复的包默认 Agent。',
      resetDefault: '恢复默认',
      resetDefaultConfirm: '将“{name}”恢复为包默认定义？对此 Agent 的本地修改将丢失，现有会话可能中断。',
      resetDefaultDone: '已将“{name}”恢复为包默认定义。',
      loading: '正在加载 Agent…',
      loadFailed: '加载 Agent 失败。',
      loadError: '加载 Agent 失败：{message}',
      retry: '重试',
      edit: '编辑',
      remove: '删除',
      noAgents: '尚未安装或添加 Agent。',
      modeCount: '{count} 个模式',
      back: 'Agent 管理',
      formAddTitle: '添加 Agent',
      formEditTitle: '编辑 Agent',
      formId: 'Agent ID',
      formName: '名称',
      formDescription: '描述',
      formProtocol: '协议',
      formCommand: '命令',
      formArgs: '参数（每行一个）',
      formCwd: '工作目录',
      formEnv: '环境变量',
      formEnvHint: '每行一个 NAME=value，保存在此 Agent 的定义中；请勿填写密钥，密钥请使用下方的凭据引用。',
      formEnvInvalid: '每行一个 NAME=value；变量名不能为空、包含空格或重复。',
      formEnvPlaceholder: 'KEY=value',
      formSecretEnv: '密钥环境变量引用',
      formSecretEnvHint: '每行一个 NAME=REF。REF 是 DSH 凭据引用名，在每次启动/重连时解析；此处只保存引用名，绝不保存密钥值。',
      formSecretEnvInvalid: '每行一个 NAME=REF，均须为合法标识符；密钥变量不得与普通环境变量同名。',
      formSecretEnvPlaceholder: 'NAME=CREDENTIAL_REF',
      formShell: '系统 shell',
      formShellHint: '自动：Windows 下使用系统 shell（.cmd 脚本需要），其他平台直接启动。',
      formShellAuto: '自动（平台默认）',
      formShellOn: '开启',
      formShellOff: '关闭',
      formToolBridge: 'DSH 工具桥',
      formToolBridgeHint: '默认关闭。“Skills（只读 MCP）”为该 Agent 创建会话级桥，用于列出并加载 DSH skills；“Skills + Goal（只读 MCP）”还会暴露当前 DSH goal。重启 Agent 会关闭桥。',
      formToolBridgeOff: '关闭',
      formToolBridgeSkills: 'Skills（只读 MCP）',
      formToolBridgeContext: 'Skills + Goal（只读 MCP）',
      formModes: '模式',
      formNoModes: '尚未发现模式。',
      formModesHint: '“测试连接”会探测模式；不测试直接保存时会自动探测。',
      formRequired: '名称和命令为必填项。',
      test: '测试连接',
      testing: '正在测试…',
      cancelTest: '取消测试',
      testTimeout: '连接测试超时。',
      testCancelled: '已取消连接测试。',
      save: '保存',
      saving: '正在保存…',
      cancel: '取消',
      testSuccess: '连接成功：{modeCount} 个模式，{modelCount} 个模型。',
      saved: 'Agent 已保存。',
      savedWithActivationError: '已保存，但尚无法确认激活成功。请测试连接或重启 DSH。',
      removed: 'Agent 已删除。',
      removeConfirm: '删除 Agent“{name}”？正在使用其 provider 的会话可能无法继续。',
      saveRestartConfirm: '保存对“{name}”的更改？该 Agent 的运行时会重建，正在使用它的会话可能中断。',
      footerNote: '当前版本仅支持 ACP 协议的 Agent。',
      labelAgent: 'Agent',
      labelMode: '模式',
      labelModel: '模型',
      labelEffort: '思考档位',
      labelDshPreset: 'DSH 预设',
      labelPreset: '预设',
      labelDefaultEffort: '默认',
      labelNoModels: '暂无可用模型',
      labelNoReasoning: '此模型没有可选的思考档位',
      nativeDescription: 'DSH 原生模型与预设',
      errorInvalidAgent: 'Agent 配置无效。请检查字段后重试。',
      errorInvalidBackend: '所选 Agent 后端不可用。',
      errorInvalidConfig: 'Agent 配置无效。',
      errorUnknownAgent: '该 Agent 已不存在。请刷新后重试。',
      errorUnsupportedProtocol: '当前仅支持 ACP 协议的 Agent。',
      errorPermissionDenied: '没有访问权限。请从 DSH 窗口完整重启后重试。',
      errorUnknownEndpoint: 'Agents Host 版本过旧。请完整退出并重启 DSH。',
      errorInternal: 'Agents Host 无法完成该请求。',
      errorRequestFailed: '无法完成请求。请检查 Host 连接后重试。',
      errorAgentUnavailable: '该 Agent 当前不可用。请检查配置并测试连接。',
    }

    const AGENT_LOCALE_DICTIONARIES = {
      zh: AGENT_LOCALE_ZH,
      en: AGENT_LOCALE_EN,
      ja: AGENT_LOCALE_EN,
      es: AGENT_LOCALE_EN,
      fr: AGENT_LOCALE_EN,
      de: AGENT_LOCALE_EN,
      ru: AGENT_LOCALE_EN,
      pt: AGENT_LOCALE_EN,
    }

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
      .dsh-am-settings { display: flex; flex-direction: column; gap: 14px; width: min(860px, 100%); min-width: 0; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }
      .dsh-am-settingsHeader { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
      .dsh-am-settingsTitle { margin: 0; font-size: 18px; line-height: 26px; font-weight: 600; }
      .dsh-am-settingsIntro { margin: 0; color: var(--dsw-alias-label-secondary); }
      .dsh-am-guide { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
      .dsh-am-guideHeader { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
      .dsh-am-guideHeading { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .dsh-am-guideTitle { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
      .dsh-am-guideProgress { display: flex; flex-direction: column; gap: 9px; }
      .dsh-am-guideStep { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
      .dsh-am-guideMarker { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; margin-top: 1px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 18px; }
      .dsh-am-guideMarkerDone { color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary); }
      .dsh-am-guideBody { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
      .dsh-am-guideStepTitle { color: var(--dsw-alias-label-primary); font-weight: 500; }
      .dsh-am-guideActions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 2px; }
      .dsh-am-settingsToolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .dsh-am-settingsActions { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .dsh-am-button { box-sizing: border-box; height: 30px; padding: 0 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap; }
      .dsh-am-button:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
      .dsh-am-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-am-button:disabled { opacity: .5; cursor: default; }
      .dsh-am-buttonPrimary { border-color: var(--dsw-alias-border-l2); font-weight: 600; }
      .dsh-am-buttonDanger { color: var(--dsw-alias-state-error-primary); }
      .dsh-am-back { height: 24px; padding: 0; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
      .dsh-am-back:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
      .dsh-am-back:disabled { opacity: .5; cursor: default; }
      .dsh-am-agentList { display: flex; flex-direction: column; gap: 10px; }
      .dsh-am-agentCard { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; min-width: 0; padding: 13px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
      .dsh-am-agentMain { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
      .dsh-am-agentTitleRow { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .dsh-am-agentName { font-size: 13px; line-height: 20px; font-weight: 600; }
      .dsh-am-agentDesc { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
      .dsh-am-agentMeta { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
      .dsh-am-agentError { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; white-space: pre-wrap; }
      .dsh-am-agentActions { display: flex; align-items: center; justify-content: flex-end; flex: none; gap: 6px; flex-wrap: wrap; }
      .dsh-am-errorText { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; white-space: pre-wrap; }
      .dsh-am-successText { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; white-space: pre-wrap; }
      .dsh-am-hint { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
      .dsh-am-form { display: flex; flex-direction: column; gap: 12px; padding: 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
      .dsh-am-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .dsh-am-fieldLabel { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 600; }
      .dsh-am-input, .dsh-am-textarea { box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; padding: 6px 9px; outline: none; }
      .dsh-am-input { height: 32px; }
      .dsh-am-textarea { min-height: 60px; resize: vertical; }
      .dsh-am-envInput { min-height: 76px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 18px; }
      select.dsh-am-input { padding-top: 0; padding-bottom: 0; cursor: pointer; }
      .dsh-am-input:focus, .dsh-am-textarea:focus { border-color: var(--dsw-alias-brand-primary); }
      .dsh-am-modeList { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .dsh-am-modeChip { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
      .dsh-am-formActions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; padding-top: 2px; }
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

    function modelProviderGroup(group, model, external) {
      if (typeof model.provider === 'string' && model.provider.length > 0 && model.provider !== group.id) {
        return model.provider
      }
      if (external === true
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

    function modelDisplayName(group, model, external) {
      const provider = modelProviderGroup(group, model, external)
      const raw = model.name || model.id
      const stripped = stripProviderPrefix(raw, provider)
      if (stripped !== raw) return stripped
      if (external === true && typeof raw === 'string') {
        const prefixed = raw.match(/^[^/:·]+\s*[/:·]\s*(.+)$/)
        if (prefixed) return prefixed[1].trim()
      }
      return raw
    }

    function currentModelLabel(groups, current, externalProviderIds, t) {
      const fallback = typeof t === 'function' ? t('labelModel') : 'Model'
      if (!current) return fallback
      const group = groups.find((candidate) => candidate.id === current.provider)
      const model = group?.models?.find((candidate) => candidate.id === current.model)
      if (model) return modelDisplayName(group, model, externalProviderIds?.has(group.id) === true)
      const raw = current.model || fallback
      const slash = raw.indexOf('/')
      return slash > 0 ? raw.slice(slash + 1) : raw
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

    function chooseProviderSelection(groups, provider, preferredModel, preferredEffort) {
      const group = groups.find((candidate) => candidate.id === provider)
      if (!group) throw new Error(`Model provider "${provider}" is unavailable`)
      const models = group.models ?? []
      if (models.length === 0) throw new Error(`Model provider "${provider}" has no available models`)
      const model = models.find((candidate) => candidate.id === preferredModel) ?? models[0]
      return buildModelSelection(groups, provider, model.id, preferredEffort)
    }

    function chooseNativeSelection(groups, nativeGroups, preferred) {
      if (preferred !== undefined) {
        const group = nativeGroups.find((candidate) => candidate.id === preferred.provider)
        if (group && (group.models ?? []).some((model) => model.id === preferred.model)) {
          return buildModelSelection(groups, preferred.provider, preferred.model, preferred.reasoningEffort)
        }
      }
      for (const group of nativeGroups) {
        const first = (group.models ?? [])[0]
        if (first !== undefined) {
          return buildModelSelection(groups, group.id, first.id, preferred?.reasoningEffort)
        }
      }
      throw new Error('No native DSH model is available')
    }

    function resolveAgentMode(agent, rememberedModeId) {
      const modes = agent?.modes ?? []
      return modes.find((mode) => mode.id === rememberedModeId)
        ?? modes.find((mode) => mode.id === agent.defaultModeId)
        ?? modes[0]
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

    function useCatalog(face) {
      const store = face?.catalog
      const [snapshot, setSnapshot] = useState(store ? store.getSnapshot() : EMPTY_CATALOG)
      useEffect(() => {
        if (!store) return undefined
        let alive = true
        const sync = () => {
          if (alive) setSnapshot(store.getSnapshot())
        }
        sync()
        const unsubscribe = store.subscribe(sync)
        if (store.getSnapshot().status === 'idle' || store.getSnapshot().status === 'error') {
          void store.refresh()
        }
        return () => {
          alive = false
          unsubscribe()
        }
      }, [store])
      return snapshot
    }

    function createCatalogStore(connection) {
      let snapshot = { status: 'idle', agents: [], error: '', errorCode: '' }
      let generation = 0
      const listeners = new Set()

      const publish = (next) => {
        snapshot = next
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch {
            // A component that unmounted must not break other subscribers.
          }
        }
      }

      async function call(endpoint, payload, signal) {
        if (!connection || !connection.rpc || typeof connection.rpc.call !== 'function') {
          throw new Error('Agent catalog RPC is unavailable')
        }
        const result = await connection.rpc.call(AGENT_CATALOG_CHANNEL, endpoint, payload, signal)
        if (!result || result.ok !== true) {
          const error = new Error(result?.error?.message || `Agent catalog request failed: ${endpoint}`)
          if (result?.error?.code) error.code = result.error.code
          throw error
        }
        return result.value
      }

      function refresh() {
        const request = ++generation
        publish({
          status: 'loading',
          agents: snapshot.agents,
          error: '',
          errorCode: '',
        })
        return (async () => {
          try {
            const value = await call('list', {})
            if (request === generation) {
              publish({
                status: 'ready',
                agents: Array.isArray(value?.agents) ? value.agents : [],
                error: '',
                errorCode: '',
              })
            }
          } catch (reason) {
            if (request === generation) {
              publish({
                status: 'error',
                agents: snapshot.agents,
                error: errorMessage(reason),
                errorCode: reason && typeof reason.code === 'string' ? reason.code : '',
              })
            }
          }
        })()
      }

      async function probe(draft, signal) {
        return call('probe', draft, signal)
      }

      async function save(draft, signal) {
        const value = await call('save', draft, signal)
        await refresh()
        return value?.agent
      }

      async function remove(id, signal) {
        await call('remove', { id }, signal)
        await refresh()
      }

      async function restoreDefaults(signal) {
        const value = await call('restoreDefaults', {}, signal)
        await refresh()
        return Array.isArray(value?.restored) ? value.restored : []
      }

      async function resetDefault(id, signal) {
        const value = await call('resetDefault', { id }, signal)
        await refresh()
        return value?.agent
      }

      return {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        refresh,
        probe,
        save,
        remove,
        restoreDefaults,
        resetDefault,
      }
    }

    function deriveView(view, catalog = EMPTY_CATALOG, t) {
      const label = (key, fallback) => typeof t === 'function' ? t(key) : fallback
      const groups = view.modelState?.groups ?? []
      const current = view.modelState?.current ?? null
      const catalogAgents = Array.isArray(catalog?.agents) ? catalog.agents : []
      const selectableAgents = catalogAgents.filter((agent) => !agent.error)
      const externalProviderIds = new Set()
      for (const agent of catalogAgents) {
        for (const mode of agent.modes ?? []) {
          if (typeof mode.providerId === 'string') externalProviderIds.add(mode.providerId)
        }
      }
      const nativeGroups = groups.filter((group) => !externalProviderIds.has(group.id))
      const defaultDshPreset = view.presets.find((preset) => preset.isDefault)?.id ?? view.presets[0]?.id ?? ''
      const currentDshPreset = view.sessionPreset || defaultDshPreset
      const nativeModes = view.presets.map((preset) => ({
        id: preset.id,
        label: preset.name || preset.id,
        description: preset.description,
        kind: 'preset',
        presetId: preset.id,
      }))
      const nativeAgent = {
        id: NATIVE_AGENT_ID,
        name: 'DSH',
        description: label('nativeDescription', 'Native DSH models and presets'),
        source: 'native',
        protocol: 'native',
        modes: nativeModes,
        providerIds: nativeGroups.map((group) => group.id),
        defaultModeId: defaultDshPreset,
      }
      const currentProviderId = typeof current?.provider === 'string' ? current.provider : undefined
      const currentAgent = selectableAgents.find((agent) =>
        (agent.modes ?? []).some((mode) => mode.providerId === currentProviderId)) ?? nativeAgent
      const isExternal = currentAgent !== nativeAgent
      const currentMode = isExternal
        ? ((currentAgent.modes ?? []).find((mode) => mode.providerId === currentProviderId)
          ?? resolveAgentMode(currentAgent))
        : (nativeModes.find((mode) => mode.id === currentDshPreset)
          ?? nativeModes.find((mode) => mode.id === defaultDshPreset)
          ?? nativeModes[0])
      const agentLabel = isExternal ? currentAgent.name : 'DSH'
      const modeLabel = currentMode?.label
        || (isExternal ? label('labelMode', 'Mode') : currentDshPreset || label('labelPreset', 'Preset'))
      return {
        groups,
        current,
        nativeGroups,
        agents: [nativeAgent, ...selectableAgents],
        currentAgent,
        currentAgentId: currentAgent.id,
        currentAgentIsExternal: isExternal,
        currentAgentLabel: agentLabel,
        currentMode,
        currentModeId: currentMode?.id ?? currentDshPreset,
        currentModeLabel: modeLabel,
        externalProviderIds,
        nativeAgent,
        currentDshPreset,
        defaultDshPreset,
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
      const { sessionId, face, useDocumentPortal, t: translate } = props
      const t = typeof translate === 'function' ? translate : (key) => AGENT_LOCALE_EN[key] ?? key
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : React.Fragment
      const view = useSessionView(sessionId, face)
      const catalog = useCatalog(face)
      const data = deriveView(view, catalog, t)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const memory = useRef(new Map())

      useEffect(() => {
        if (!data.current || !data.currentAgent) return
        memory.current.set(data.currentAgent.id, {
          modeId: data.currentMode?.id,
          provider: data.current.provider,
          model: data.current.model,
          ...(data.current.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: data.current.reasoningEffort }),
        })
      }, [
        data.currentAgent?.id,
        data.currentMode?.id,
        data.current?.provider,
        data.current?.model,
        data.current?.reasoningEffort,
      ])

      useEffect(() => {
        const directory = view.directoryRef.current
        if (!directory || typeof directory.load !== 'function') return
        try {
          directory.load().catch(() => {})
        } catch {
          // The catalog can refresh without a model directory.
        }
      }, [catalog])

      if (!sessionId || !face) return null
      if (!view.modelState && view.presets.length === 0) return null

      const directory = view.directoryRef.current ?? face.directory(sessionId)
      const agentId = data.currentAgentId
      const agentLabel = data.currentAgentLabel
      const agentOptions = data.agents.map((agent) => ({
        id: agent.id,
        label: agent.name,
        description: agent.source === 'native' ? t('nativeDescription') : agent.description,
      }))
      const modeOptions = (data.currentAgent?.modes ?? []).map((mode) => ({
        id: mode.id,
        label: mode.label,
        description: mode.description,
      }))
      const modeId = data.currentModeId
      const modeLabel = data.currentModeLabel

      const agentLocked = data.started
      const modeLocked = data.started && !data.currentAgentIsExternal

      async function run(action) {
        setBusy(true)
        setError('')
        try {
          await action()
        } catch (reason) {
          setError(localizedErrorMessage(reason, t))
        } finally {
          setBusy(false)
        }
      }

      function chooseAgent(id) {
        if (busy || agentLocked || id === agentId) return
        void run(async () => {
          const target = data.agents.find((agent) => agent.id === id)
          if (!target) throw new Error('Selected agent is unavailable')
          const remembered = memory.current.get(id)
          if (target.source === 'native') {
            await selectDirectorySelection(
              directory,
              chooseNativeSelection(data.groups, data.nativeGroups, remembered),
            )
            return
          }
          const targetMode = resolveAgentMode(target, remembered?.modeId)
          if (!targetMode) throw new Error(`Agent "${target.name}" has no available modes`)
          await selectDirectorySelection(
            directory,
            chooseProviderSelection(
              data.groups,
              targetMode.providerId,
              remembered?.model ?? data.current?.model,
              remembered?.reasoningEffort ?? data.current?.reasoningEffort,
            ),
          )
        })
      }

      function chooseMode(id) {
        if (busy || modeLocked || id === modeId) return
        void run(async () => {
          if (data.currentAgentIsExternal) {
            const targetMode = (data.currentAgent.modes ?? []).find((mode) => mode.id === id)
            if (!targetMode) throw new Error('Selected mode is unavailable')
            await selectDirectorySelection(
              directory,
              chooseProviderSelection(
                data.groups,
                targetMode.providerId,
                data.current?.model,
                data.current?.reasoningEffort,
              ),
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
            title: t('labelAgent'),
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
            title: data.currentAgentIsExternal ? t('labelMode') : t('labelDshPreset'),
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
        t,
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
          }, h('span', { className: 'dsh-am-cellLabel' }, t('labelModel')),
          h('span', { className: 'dsh-am-cellValue' }, modelLabel),
          h(ChevronRight)),
          hasEffort
            ? h('button', {
              key: 'effort',
              type: 'button',
              role: 'menuitem',
              className: 'dsh-am-cell',
              onClick: () => setPane('effort'),
            }, h('span', { className: 'dsh-am-cellLabel' }, t('labelEffort')),
            h('span', { className: 'dsh-am-cellValue' }, effortLabel),
            h(ChevronRight))
            : null,
        ]
      } else if (pane === 'model') {
        menuContent = modelOptions.length > 0
          ? renderMenuOptions(modelOptions, selectedModelId, chooseModel)
          : h('div', { className: 'dsh-am-empty' }, t('labelNoModels'))
      } else {
        menuContent = effortOptions.length > 0
          ? renderMenuOptions(effortOptions, '__none__', chooseEffort)
          : h('div', { className: 'dsh-am-empty' }, t('labelNoReasoning'))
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
      const { sessionId, face, useDocumentPortal, locked, t: translate } = props
      const t = typeof translate === 'function' ? translate : (key) => AGENT_LOCALE_EN[key] ?? key
      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : React.Fragment
      const view = useSessionView(sessionId, face)
      const catalog = useCatalog(face)
      const data = deriveView(view, catalog, t)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      useEffect(() => {
        const directory = view.directoryRef.current
        if (!directory || typeof directory.load !== 'function') return
        try {
          directory.load().catch(() => {})
        } catch {
          // The catalog can refresh without a model directory.
        }
      }, [catalog])

      if (!sessionId || !face) return null

      const directory = view.directoryRef.current ?? face.directory(sessionId)
      const options = []
      const modelGroups = data.currentAgentIsExternal
        ? data.groups.filter((group) => group.id === data.current?.provider)
        : data.nativeGroups
      for (const group of modelGroups) {
        const external = data.externalProviderIds.has(group.id)
        for (const model of group.models ?? []) {
          options.push({
            id: modelKey(group.id, model.id),
            label: modelDisplayName(group, model, external),
            description: model.description,
            group: modelProviderGroup(group, model, external),
          })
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
            label: t('labelDefaultEffort'),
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
      const baseLabel = currentModelLabel(data.groups, data.current, data.externalProviderIds, t)
      const effortName = reasoning?.efforts.find((effort) => effort.id === currentEffort)?.name
      const effortLabel = !hasEffort
        ? ''
        : (effortName ?? (currentEffort === undefined ? t('labelDefaultEffort') : currentEffort))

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
          setError(localizedErrorMessage(reason, t))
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
          setError(localizedErrorMessage(reason, t))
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
            t,
          }),
          error ? h('span', { className: 'dsh-am-status', role: 'status', title: error }, error) : null))
    }

    const GUIDE_DISMISSED_KEY = 'dsh-agent-mode.guide.dismissed'

    function newAgentId() {
      return `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    }

    function splitArgsText(text) {
      return String(text)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    }

    function envToText(env) {
      if (env === null || typeof env !== 'object') return ''
      return Object.entries(env)
        .filter(([, value]) => typeof value === 'string')
        .map(([name, value]) => `${name}=${value}`)
        .join('\n')
    }

    function parseEnvText(text) {
      const env = {}
      const lines = String(text ?? '').split(/\r?\n/)
      for (const rawLine of lines) {
        const trimmed = rawLine.trim()
        if (trimmed.length === 0 || trimmed.startsWith('#')) continue
        const equals = rawLine.indexOf('=')
        if (equals < 1) throw new Error('invalid environment line')
        const name = rawLine.slice(0, equals).trim()
        if (name.length === 0 || /\s/.test(name) || name.includes('=')) {
          throw new Error('invalid environment name')
        }
        if (Object.prototype.hasOwnProperty.call(env, name)) {
          throw new Error(`duplicate environment name ${name}`)
        }
        env[name] = rawLine.slice(equals + 1)
      }
      return env
    }

    function parseSecretEnvText(text, plainEnv = {}) {
      const secretEnv = {}
      const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/
      for (const [name, rawValue] of Object.entries(parseEnvText(text))) {
        const reference = rawValue.trim()
        if (!identifier.test(name) || !identifier.test(reference)) {
          throw new Error('invalid secret environment reference')
        }
        if (Object.prototype.hasOwnProperty.call(plainEnv, name)) {
          throw new Error('secret environment name overlaps plain environment')
        }
        secretEnv[name] = reference
      }
      return secretEnv
    }

    function draftFromAgent(agent) {
      return {
        kind: 'edit',
        id: agent.id,
        name: agent.name || '',
        description: agent.description || '',
        protocol: agent.protocol || 'acp',
        command: agent.launch?.command || '',
        argsText: (agent.launch?.args ?? []).join('\n'),
        cwd: agent.launch?.cwd || '',
        defaultModeId: agent.defaultModeId,
        modes: (agent.modes ?? []).map((mode) => ({ ...mode })),
        capabilities: agent.capabilities,
        version: agent.version,
        metadata: agent.metadata,
        modelContextWindow: agent.contextWindow,
        discoverModels: agent.discoverModels,
        toolBridge: agent.toolBridge ?? 'off',
        envText: envToText(agent.launch?.env),
        secretEnvText: envToText(agent.launch?.secretEnv),
        shellMode: agent.launch?.shell === true
          ? 'on'
          : agent.launch?.shell === false
            ? 'off'
            : 'auto',
        probe: null,
      }
    }

    function draftToPayload(draft) {
      const env = parseEnvText(draft.envText)
      const secretEnv = parseSecretEnvText(draft.secretEnvText, env)
      const shellMode = draft.shellMode ?? 'auto'
      return {
        id: draft.id,
        name: draft.name.trim(),
        ...(draft.description.trim().length > 0 ? { description: draft.description.trim() } : {}),
        protocol: draft.protocol || 'acp',
        launch: {
          command: draft.command.trim(),
          args: splitArgsText(draft.argsText),
          ...(draft.cwd.trim().length > 0 ? { cwd: draft.cwd.trim() } : {}),
          ...(Object.keys(env).length === 0 ? {} : { env }),
          ...(Object.keys(secretEnv).length === 0 ? {} : { secretEnv }),
          ...(shellMode === 'on' ? { shell: true } : shellMode === 'off' ? { shell: false } : {}),
        },
        modes: (draft.modes ?? []).map((mode) => ({
          id: mode.id,
          label: mode.label,
          ...(mode.description === undefined ? {} : { description: mode.description }),
          ...(mode.acpModeId === undefined ? {} : { acpModeId: mode.acpModeId }),
          providerId: mode.providerId,
        })),
        ...(draft.defaultModeId === undefined ? {} : { defaultModeId: draft.defaultModeId }),
        ...(draft.capabilities === undefined ? {} : { capabilities: draft.capabilities }),
        ...(draft.version === undefined ? {} : { version: draft.version }),
        ...(draft.metadata === undefined ? {} : { metadata: draft.metadata }),
        ...(draft.modelContextWindow === undefined ? {} : { modelContextWindow: draft.modelContextWindow }),
        ...(draft.discoverModels === undefined ? {} : { discoverModels: draft.discoverModels }),
        ...(draft.toolBridge === 'skills' || draft.toolBridge === 'context'
          ? { toolBridge: draft.toolBridge }
          : {}),
      }
    }

    function runtimeSettingsChanged(agent, draft) {
      const before = draftToPayload(draftFromAgent(agent))
      const after = draftToPayload(draft)
      const relevant = (value) => JSON.stringify({
        protocol: value.protocol,
        launch: value.launch,
        modes: value.modes,
        capabilities: value.capabilities,
        version: value.version,
        metadata: value.metadata,
        modelContextWindow: value.modelContextWindow,
        discoverModels: value.discoverModels,
        toolBridge: value.toolBridge,
      })
      return relevant(before) !== relevant(after)
    }

    function isHostNotReadyError(message) {
      return /HTTP 405|transport failure|\/dsh-agents|RPC is unavailable|Failed to fetch/i.test(String(message || ''))
    }

    const ERROR_CODE_KEYS = {
      'invalid-agent': 'errorInvalidAgent',
      'invalid-backend': 'errorInvalidBackend',
      'invalid-config': 'errorInvalidConfig',
      'unknown-agent': 'errorUnknownAgent',
      'unsupported-protocol': 'errorUnsupportedProtocol',
      'permission-denied': 'errorPermissionDenied',
      'unknown-endpoint': 'errorUnknownEndpoint',
      'internal': 'errorInternal',
      'probe-timeout': 'testTimeout',
      'probe-cancelled': 'testCancelled',
    }

    function localizedErrorMessage(reason, t) {
      const code = reason && typeof reason.code === 'string' ? reason.code : undefined
      if (code !== undefined && Object.prototype.hasOwnProperty.call(ERROR_CODE_KEYS, code)) {
        return t(ERROR_CODE_KEYS[code])
      }
      const message = errorMessage(reason)
      if (isHostNotReadyError(message)) return t('hostNotReady')
      return t('errorRequestFailed')
    }

    function catalogErrorMessage(message, t, code) {
      if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODE_KEYS, code)) {
        return t(ERROR_CODE_KEYS[code])
      }
      if (!message) return t('loadFailed')
      if (isHostNotReadyError(message)) return t('hostNotReady')
      return t('errorRequestFailed')
    }

    function probeErrorMessage(reason, t) {
      if (reason && reason.code === 'probe-timeout') return t('testTimeout')
      if (reason && reason.code === 'probe-cancelled') return t('testCancelled')
      return localizedErrorMessage(reason, t)
    }

    function SettingsAgents(props) {
      const { face, t } = props
      const catalog = useCatalog(face)
      const [editing, setEditing] = useState(null)
      const [busy, setBusy] = useState(false)
      const [busyAction, setBusyAction] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [showGuide, setShowGuide] = useState(() => {
        try {
          return window.localStorage.getItem(GUIDE_DISMISSED_KEY) !== '1'
        } catch {
          return true
        }
      })
      const [rowTests, setRowTests] = useState({})
      const [testedAgents, setTestedAgents] = useState({})
      const rowControllers = useRef(new Map())
      const editorProbe = useRef(null)

      useEffect(() => {
        if (face?.catalog) void face.catalog.refresh()
      }, [face])

      useEffect(() => () => {
        for (const controller of rowControllers.current.values()) controller.abort()
        if (editorProbe.current) editorProbe.current.abort()
      }, [])

      const agents = Array.isArray(catalog.agents) ? catalog.agents : []

      function clearMessages() {
        setError('')
        setNotice('')
      }

      function markTested(id) {
        setTestedAgents((current) => current[id] ? current : { ...current, [id]: true })
      }

      function removeRowTest(id) {
        setRowTests((current) => {
          if (!(id in current)) return current
          const { [id]: _removed, ...rest } = current
          return rest
        })
      }

      function dismissGuide() {
        setShowGuide(false)
        try {
          window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1')
        } catch {
          // The guide can still be hidden for this page lifetime.
        }
      }

      function openGuide() {
        setShowGuide(true)
        try {
          window.localStorage.removeItem(GUIDE_DISMISSED_KEY)
        } catch {
          // The guide can still be shown for this page lifetime.
        }
      }

      function startAdd() {
        clearMessages()
        setEditing({
          kind: 'add',
          id: newAgentId(),
          name: '',
          description: '',
          protocol: 'acp',
          command: '',
          argsText: '',
          cwd: '',
          defaultModeId: undefined,
          modes: [],
          capabilities: undefined,
          version: undefined,
          metadata: undefined,
          modelContextWindow: undefined,
          discoverModels: undefined,
          toolBridge: 'off',
          envText: '',
          secretEnvText: '',
          shellMode: 'auto',
          probe: null,
        })
      }

      function startEdit(agent) {
        clearMessages()
        setEditing({ ...draftFromAgent(agent), kind: 'edit' })
      }

      function closeEditor() {
        if (editorProbe.current) {
          editorProbe.current.abort()
          editorProbe.current = null
        }
        setEditing(null)
        setError('')
      }

      function setField(field, value) {
        setEditing((current) => {
          if (!current) return current
          const next = { ...current, [field]: value }
          if (field === 'command' || field === 'argsText' || field === 'cwd'
            || field === 'envText' || field === 'secretEnvText' || field === 'shellMode') {
            next.modes = []
            next.probe = null
          }
          return next
        })
        setError('')
        setNotice('')
      }

      function validateDraft(draft) {
        if (!draft.name.trim() || !draft.command.trim()) return t('formRequired')
        try {
          parseEnvText(draft.envText)
        } catch {
          return t('formEnvInvalid')
        }
        try {
          parseSecretEnvText(draft.secretEnvText, parseEnvText(draft.envText))
        } catch {
          return t('formSecretEnvInvalid')
        }
        return ''
      }

      async function run(action, kind) {
        setBusy(true)
        setBusyAction(kind)
        clearMessages()
        try {
          await action()
        } catch (reason) {
          setError(probeErrorMessage(reason, t))
        } finally {
          setBusy(false)
          setBusyAction('')
        }
      }

      function testConnection() {
        if (!editing) return
        if (busy && busyAction === 'test' && editorProbe.current) {
          const active = editorProbe.current
          editorProbe.current = null
          active.abort()
          setBusy(false)
          setBusyAction('')
          return
        }
        if (busy) return
        const problem = validateDraft(editing)
        if (problem) {
          setError(problem)
          return
        }
        const controller = new AbortController()
        editorProbe.current = controller
        clearMessages()
        setBusy(true)
        setBusyAction('test')
        void (async () => {
          try {
            const result = await face.catalog.probe(draftToPayload(editing), controller.signal)
            if (controller.signal.aborted) return
            setEditing((current) => current ? {
              ...current,
              modes: result.modes ?? [],
              probe: result,
            } : current)
            setNotice(t('testSuccess', {
              modeCount: (result.modes ?? []).length,
              modelCount: (result.models ?? []).length,
            }))
            if (editing.kind === 'edit') markTested(editing.id)
          } catch (reason) {
            if (!controller.signal.aborted) setError(probeErrorMessage(reason, t))
          } finally {
            if (editorProbe.current === controller) {
              editorProbe.current = null
              setBusy(false)
              setBusyAction('')
            }
          }
        })()
      }

      function testRow(agent) {
        const active = rowControllers.current.get(agent.id)
        if (active) {
          active.abort()
          rowControllers.current.delete(agent.id)
          removeRowTest(agent.id)
          return
        }
        const controller = new AbortController()
        rowControllers.current.set(agent.id, controller)
        setRowTests((current) => ({ ...current, [agent.id]: { status: 'testing' } }))
        void (async () => {
          try {
            const result = await face.catalog.probe(
              draftToPayload(draftFromAgent(agent)),
              controller.signal,
            )
            if (controller.signal.aborted) return
            setRowTests((current) => ({
              ...current,
              [agent.id]: {
                status: 'success',
                modes: result.modes ?? [],
                models: result.models ?? [],
              },
            }))
            markTested(agent.id)
          } catch (reason) {
            if (controller.signal.aborted) {
              if (rowControllers.current.get(agent.id) === controller) {
                rowControllers.current.delete(agent.id)
                removeRowTest(agent.id)
              }
              return
            }
            setRowTests((current) => ({
              ...current,
              [agent.id]: {
                status: 'error',
                message: /secret environment|overlaps plain environment|invalid environment/i
                  .test(errorMessage(reason))
                  ? t('formSecretEnvInvalid')
                  : probeErrorMessage(reason, t),
              },
            }))
          } finally {
            if (rowControllers.current.get(agent.id) === controller) {
              rowControllers.current.delete(agent.id)
            }
          }
        })()
      }

      function saveAgent() {
        if (!editing) return
        const problem = validateDraft(editing)
        if (problem) {
          setError(problem)
          return
        }
        const draft = editing
        const existing = draft.kind === 'edit' ? agents.find((agent) => agent.id === draft.id) : undefined
        if (existing && runtimeSettingsChanged(existing, draft)
          && !window.confirm(t('saveRestartConfirm', { name: existing.name }))) {
          return
        }
        void run(async () => {
          if (editorProbe.current) {
            editorProbe.current.abort()
            editorProbe.current = null
          }
          const saved = await face.catalog.save(draftToPayload(draft))
          setEditing(null)
          removeRowTest(draft.id)
          if (saved && !saved.error) markTested(saved.id)
          setNotice(saved && saved.error ? t('savedWithActivationError') : t('saved'))
        }, 'save')
      }

      function removeAgent(agent) {
        if (!window.confirm(t('removeConfirm', { name: agent.name }))) return
        void run(async () => {
          await face.catalog.remove(agent.id)
          const active = rowControllers.current.get(agent.id)
          if (active) {
            active.abort()
            rowControllers.current.delete(agent.id)
          }
          removeRowTest(agent.id)
          setTestedAgents((current) => {
            if (!(agent.id in current)) return current
            const { [agent.id]: _removed, ...rest } = current
            return rest
          })
          setNotice(t('removed'))
        }, 'remove')
      }

      function resetAgent(agent) {
        if (!window.confirm(t('resetDefaultConfirm', { name: agent.name }))) return
        void run(async () => {
          const active = rowControllers.current.get(agent.id)
          if (active) {
            active.abort()
            rowControllers.current.delete(agent.id)
          }
          removeRowTest(agent.id)
          const saved = await face.catalog.resetDefault(agent.id)
          setTestedAgents((current) => {
            if (!(agent.id in current)) return current
            const { [agent.id]: _removed, ...rest } = current
            return rest
          })
          setNotice(t('resetDefaultDone', { name: saved?.name ?? agent.name }))
        }, 'reset')
      }

      function startChat() {
        const opened = typeof face.openNewSession === 'function' && face.openNewSession()
        if (!opened) {
          clearMessages()
          setNotice(t('startChatUnavailable'))
        }
      }

      function restorePackageDefaults() {
        void run(async () => {
          const restored = await face.catalog.restoreDefaults()
          setNotice(restored.length > 0
            ? t('restoreDefaultsDone', { count: restored.length })
            : t('restoreDefaultsNone'))
        }, 'restore')
      }

      function field(label, control) {
        return h('label', { className: 'dsh-am-field' },
          h('span', { className: 'dsh-am-fieldLabel' }, label),
          control)
      }

      function renderGuide() {
        if (!showGuide) return null
        const hostReady = catalog.status === 'ready' || (catalog.status === 'loading' && agents.length > 0)
        const readyAgents = agents.filter((agent) => !agent.error)
        const testedAgent = agents.find((agent) => testedAgents[agent.id] === true && !agent.error)
        const header = h('div', { className: 'dsh-am-guideHeader' },
          h('div', { className: 'dsh-am-guideHeading' },
            h('h3', { className: 'dsh-am-guideTitle' }, t('guideTitle'))),
          h('button', {
            type: 'button',
            className: 'dsh-am-button',
            disabled: busy,
            onClick: dismissGuide,
          }, t('guideHide')))
        if (catalog.status === 'error') {
          return h('section', { className: 'dsh-am-guide', 'aria-label': t('guideTitle') },
            header,
            h('p', { className: 'dsh-am-errorText', role: 'status' },
          catalogErrorMessage(catalog.error, t, catalog.errorCode)),
            h('div', { className: 'dsh-am-guideActions' },
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy,
                onClick: () => { void face.catalog.refresh() },
              }, t('retry'))))
        }
        const step = (number, title, hint, done, extra) => h('div', {
          key: number,
          className: 'dsh-am-guideStep',
        }, h('span', {
          className: `dsh-am-guideMarker${done ? ' dsh-am-guideMarkerDone' : ''}`,
          'aria-hidden': true,
        }, done ? '✓' : String(number)),
        h('div', { className: 'dsh-am-guideBody' },
          h('span', { className: 'dsh-am-guideStepTitle' }, title),
          hint ? h('span', { className: 'dsh-am-hint' }, hint) : null,
          extra ?? null))
        return h('section', { className: 'dsh-am-guide', 'aria-label': t('guideTitle') },
          header,
          h('div', { className: 'dsh-am-guideProgress' },
            step(1, t('guideStepHost'), hostReady ? t('guideHostReady') : t('guideHostPending'), hostReady),
            step(
              2,
              t('guideStepAgents'),
              readyAgents.length > 0
                ? t('guideAgentsReady', { count: readyAgents.length })
                : t('guideAgentsPending'),
              readyAgents.length > 0,
            ),
            step(
              3,
              t('guideStepTest'),
              testedAgent ? t('guideTestDone', { name: testedAgent.name }) : t('guideTestPending'),
              Boolean(testedAgent),
            ),
            step(
              4,
              t('guideStepStart'),
              t('guideStartHint'),
              false,
              h('div', { className: 'dsh-am-guideActions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-am-button dsh-am-buttonPrimary',
                  disabled: busy,
                  onClick: startChat,
                }, t('startChat'))),
            )))
      }

      function renderList() {
        const toolbar = h('div', { className: 'dsh-am-settingsToolbar' },
          h('div', { className: 'dsh-am-settingsActions' },
            !showGuide
              ? h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy,
                onClick: openGuide,
              }, t('quickStart'))
              : null,
            h('button', {
              type: 'button',
              className: 'dsh-am-button dsh-am-buttonPrimary',
              disabled: busy,
              onClick: startAdd,
            }, t('add')),
            h('button', {
              type: 'button',
              className: 'dsh-am-button',
              disabled: busy,
              onClick: () => { void face.catalog.refresh() },
            }, t('refresh')),
            h('button', {
              type: 'button',
              className: 'dsh-am-button',
              disabled: busy,
              title: t('restoreDefaultsHint'),
              onClick: restorePackageDefaults,
            }, busy && busyAction === 'restore' ? t('restoringDefaults') : t('restoreDefaults'))))

        const loading = catalog.status === 'loading' && agents.length === 0
        const cardNodes = agents.map((agent) => {
          const modeCount = (agent.modes ?? []).length
          const meta = `${String(agent.protocol || 'acp').toUpperCase()} · ${t('modeCount', { count: modeCount })}`
          const rowTest = rowTests[agent.id]
          return h('div', { key: agent.id, className: 'dsh-am-agentCard' },
            h('div', { className: 'dsh-am-agentMain' },
              h('div', { className: 'dsh-am-agentTitleRow' },
                h('span', { className: 'dsh-am-agentName' }, agent.name)),
              agent.description
                ? h('div', { className: 'dsh-am-agentDesc' }, agent.description)
                : null,
              h('div', { className: 'dsh-am-agentMeta' }, meta),
              h('div', { className: 'dsh-am-agentMeta' }, agent.id),
              agent.error ? h('div', { className: 'dsh-am-agentError' }, t('errorAgentUnavailable')) : null,
              rowTest?.status === 'testing'
                ? h('div', { className: 'dsh-am-hint' }, t('testing'))
                : null,
              rowTest?.status === 'success'
                ? h('div', { className: 'dsh-am-successText', role: 'status' },
                  t('testSuccess', {
                    modeCount: (rowTest.modes ?? []).length,
                    modelCount: (rowTest.models ?? []).length,
                  }))
                : null,
              rowTest?.status === 'error'
                ? h('div', { className: 'dsh-am-errorText', role: 'status' }, rowTest.message)
                : null),
            h('div', { className: 'dsh-am-agentActions' },
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy,
                onClick: () => testRow(agent),
              }, rowTest?.status === 'testing' ? t('cancelTest') : t('test')),
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy,
                onClick: () => startEdit(agent),
              }, t('edit')),
              agent.canResetToDefault
                ? h('button', {
                  type: 'button',
                  className: 'dsh-am-button',
                  disabled: busy,
                  onClick: () => resetAgent(agent),
                }, t('resetDefault'))
                : null,
              h('button', {
                type: 'button',
                className: 'dsh-am-button dsh-am-buttonDanger',
                disabled: busy,
                onClick: () => removeAgent(agent),
              }, t('remove'))))
        })

        return h(React.Fragment, null,
          showGuide ? renderGuide() : null,
          toolbar,
          catalog.status === 'error' && !showGuide
            ? h('div', { className: 'dsh-am-errorText', role: 'status' },
            catalogErrorMessage(catalog.error, t, catalog.errorCode),
              ' ',
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                onClick: () => { void face.catalog.refresh() },
              }, t('retry')))
            : null,
          loading ? h('div', { className: 'dsh-am-hint' }, t('loading')) : null,
          error ? h('div', { className: 'dsh-am-errorText', role: 'status' }, error) : null,
          notice ? h('div', { className: 'dsh-am-successText', role: 'status' }, notice) : null,
          h('div', { className: 'dsh-am-agentList' }, cardNodes),
          agents.length === 0 && !loading ? h('div', { className: 'dsh-am-hint' }, t('noAgents')) : null,
          h('p', { className: 'dsh-am-hint' }, t('footerNote')))
      }

      function renderEditor() {
        const draft = editing
        const modes = draft.modes ?? []
        const modeNodes = modes.length > 0
          ? modes.map((mode) => h('span', { key: mode.id, className: 'dsh-am-modeChip' }, mode.label))
          : [h('span', { key: 'no-modes', className: 'dsh-am-hint' }, t('formNoModes'))]
        return h(React.Fragment, null,
          h('div', { className: 'dsh-am-settingsHeader' },
            h('button', {
              type: 'button',
              className: 'dsh-am-back',
              disabled: busy,
              onClick: closeEditor,
            }, `← ${t('back')}`),
            h('h2', { className: 'dsh-am-settingsTitle' },
              draft.kind === 'add'
                ? t('formAddTitle')
                : t('formEditTitle'))),
          h('div', { className: 'dsh-am-form' },
            h('p', { className: 'dsh-am-hint' }, `${t('formId')}: ${draft.id}`),
            field(t('formName'), h('input', {
              className: 'dsh-am-input',
              value: draft.name,
              onChange: (event) => setField('name', event.target.value),
            })),
            field(t('formDescription'), h('textarea', {
              className: 'dsh-am-textarea',
              rows: 2,
              value: draft.description,
              onChange: (event) => setField('description', event.target.value),
            })),
            field(t('formProtocol'), h('div', { className: 'dsh-am-hint' }, 'ACP')),
            field(t('formCommand'), h('input', {
              className: 'dsh-am-input',
              value: draft.command,
              onChange: (event) => setField('command', event.target.value),
            })),
            field(t('formArgs'), h('textarea', {
              className: 'dsh-am-textarea',
              rows: 3,
              value: draft.argsText,
              onChange: (event) => setField('argsText', event.target.value),
            })),
            field(t('formCwd'), h('input', {
              className: 'dsh-am-input',
              value: draft.cwd,
              onChange: (event) => setField('cwd', event.target.value),
            })),
            h('div', { className: 'dsh-am-field' },
              h('label', { className: 'dsh-am-fieldLabel', htmlFor: 'dsh-am-env' }, t('formEnv')),
              h('textarea', {
                id: 'dsh-am-env',
                'aria-describedby': 'dsh-am-env-hint',
                className: 'dsh-am-textarea dsh-am-envInput',
                rows: 3,
                value: draft.envText,
                placeholder: t('formEnvPlaceholder'),
                spellCheck: false,
                onChange: (event) => setField('envText', event.target.value),
              }),
              h('p', { id: 'dsh-am-env-hint', className: 'dsh-am-hint' }, t('formEnvHint'))),
            h('div', { className: 'dsh-am-field' },
              h('label', { className: 'dsh-am-fieldLabel', htmlFor: 'dsh-am-secret-env' }, t('formSecretEnv')),
              h('textarea', {
                id: 'dsh-am-secret-env',
                'aria-describedby': 'dsh-am-secret-env-hint',
                className: 'dsh-am-textarea dsh-am-envInput',
                rows: 3,
                value: draft.secretEnvText,
                placeholder: t('formSecretEnvPlaceholder'),
                spellCheck: false,
                onChange: (event) => setField('secretEnvText', event.target.value),
              }),
              h('p', { id: 'dsh-am-secret-env-hint', className: 'dsh-am-hint' }, t('formSecretEnvHint'))),
            h('div', { className: 'dsh-am-field' },
              h('label', { className: 'dsh-am-fieldLabel', htmlFor: 'dsh-am-shell' }, t('formShell')),
              h('select', {
                id: 'dsh-am-shell',
                'aria-describedby': 'dsh-am-shell-hint',
                className: 'dsh-am-input',
                value: draft.shellMode,
                onChange: (event) => setField('shellMode', event.target.value),
              },
              h('option', { value: 'auto' }, t('formShellAuto')),
              h('option', { value: 'on' }, t('formShellOn')),
              h('option', { value: 'off' }, t('formShellOff'))),
              h('p', { id: 'dsh-am-shell-hint', className: 'dsh-am-hint' }, t('formShellHint'))),
            h('div', { className: 'dsh-am-field' },
              h('label', { className: 'dsh-am-fieldLabel', htmlFor: 'dsh-am-tool-bridge' }, t('formToolBridge')),
              h('select', {
                id: 'dsh-am-tool-bridge',
                'aria-describedby': 'dsh-am-tool-bridge-hint',
                className: 'dsh-am-input',
                value: draft.toolBridge ?? 'off',
                onChange: (event) => setField('toolBridge', event.target.value),
              },
              h('option', { value: 'off' }, t('formToolBridgeOff')),
              h('option', { value: 'skills' }, t('formToolBridgeSkills')),
              h('option', { value: 'context' }, t('formToolBridgeContext'))),
              h('p', { id: 'dsh-am-tool-bridge-hint', className: 'dsh-am-hint' }, t('formToolBridgeHint'))),
            h('div', { className: 'dsh-am-field' },
              h('span', { className: 'dsh-am-fieldLabel' }, t('formModes')),
              h('div', { className: 'dsh-am-modeList' }, modeNodes),
              h('p', { className: 'dsh-am-hint' }, t('formModesHint'))),
            error ? h('div', { className: 'dsh-am-errorText', role: 'status' }, error) : null,
            notice ? h('div', { className: 'dsh-am-successText', role: 'status' }, notice) : null,
            h('div', { className: 'dsh-am-formActions' },
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy,
                onClick: closeEditor,
              }, t('cancel')),
              h('button', {
                type: 'button',
                className: 'dsh-am-button',
                disabled: busy && busyAction !== 'test',
                onClick: testConnection,
              }, busy && busyAction === 'test' ? t('cancelTest') : t('test')),
              h('button', {
                type: 'button',
                className: 'dsh-am-button dsh-am-buttonPrimary',
                disabled: busy,
                onClick: saveAgent,
              }, busy && busyAction === 'save' ? t('saving') : t('save')))))
      }

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'dsh-am-settings' },
          editing === null
            ? h(React.Fragment, null,
              h('div', { className: 'dsh-am-settingsHeader' },
                h('h2', { className: 'dsh-am-settingsTitle' }, t('title')),
                h('p', { className: 'dsh-am-settingsIntro' }, t('intro'))),
              renderList())
            : renderEditor()))
    }

    function HideShippedPreset() {
      return null
    }

    return {
      __test: {
        localeDictionaries: AGENT_LOCALE_DICTIONARIES,
        createCatalogStore,
        deriveView,
        chooseNativeSelection,
        chooseProviderSelection,
        resolveAgentMode,
        modelProviderGroup,
        modelDisplayName,
        currentModelLabel,
        draftFromAgent,
        draftToPayload,
        runtimeSettingsChanged,
        isHostNotReadyError,
        localizedErrorMessage,
        catalogErrorMessage,
        probeErrorMessage,
      },
      inject: [
        'slots',
        'sessions',
        'remote',
        'remote.agentPresets',
        'modelDirectories',
        'connection',
        'locale',
      ],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(AGENT_LOCALE_NAMESPACE, AGENT_LOCALE_DICTIONARIES),
          'dsh-agent-mode: translations',
        )
        const t = ctx.locale.bind(AGENT_LOCALE_NAMESPACE)
        const catalog = createCatalogStore(ctx.connection)
        void catalog.refresh()
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          ctx.effect(() => {
            const onFocus = () => {
              void catalog.refresh()
            }
            window.addEventListener('focus', onFocus)
            return () => window.removeEventListener('focus', onFocus)
          }, 'dsh-agent-mode: refresh agents on focus')
        }
        const face = {
          catalog,
          t,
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
          openNewSession() {
            try {
              const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
              if (workspace && typeof workspace.startSession === 'function') {
                workspace.startSession()
                return true
              }
            } catch {
              // Fall back to the guide's manual instructions.
            }
            return false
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

        try {
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'agents',
            order: 25,
            label: () => t('nav'),
            inject: () => ({ face, t }),
          }, SettingsAgents))
        } catch (error) {
          console.error('dsh-agent-mode: settings page registration failed', error)
        }

        try {
          ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
            name: 'conversation.input.left',
            id: 'agent-preset',
            priority: -1,
            inject: () => ({}),
          }, HideShippedPreset))
        } catch (error) {
          console.error('dsh-agent-mode: preset seat registration failed', error)
        }

        try {
          ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
            name: 'conversation.input.right',
            id: 'agent-mode',
            order: 10,
            inject: () => ({ face, t }),
          }, AgentModeControl))
        } catch (error) {
          console.error('dsh-agent-mode: mode seat registration failed', error)
        }

        try {
          ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
            name: 'conversation.input.model',
            priority: -1,
            inject: () => ({ face, t }),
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
