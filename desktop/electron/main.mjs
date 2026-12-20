/**
 * 金乌（JW）桌面外壳主进程（Electron ESM）。
 *
 * 唯一进程监管者：
 * - 直接 spawn 随包 Python：`<python> -m jw.desktop_server --workdir <workspace> --port <backendPort>`
 * - 直接 spawn 随包 Node：`<node> <runtime>/webui/dist/server.js`
 * - 不使用系统 python/node/npm/uv，也不复用 `jw --ui webui` 的双进程启动器
 * - 后端输出 → `<userData>/logs/backend.log`，前端输出 → `<userData>/logs/webui.log`，
 *   桌面自身 → `<userData>/logs/desktop.log`
 * - 并行启动，前端根路径健康后即 loadURL；后端和智能体就绪分别显示
 *
 * 退出：before-quit 拦截并异步清理（幂等、有超时），确保不残留
 * Python / Node 服务进程；清理异常仍允许退出并记录错误。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { app, BrowserWindow, Menu, dialog, ipcMain, shell } from 'electron';

import { buildApplicationMenu } from './menu.mjs';
import { startDesktopBridge, BRIDGE_MODELS_PATH } from './lib/desktop-bridge.mjs';
import {
  buildBackendEnvironment,
  buildWebuiEnvironment,
  isSecretEnvName,
} from './lib/environment.mjs';
import { renderErrorPage } from './lib/error-page.mjs';
import { importLegacyData } from './lib/legacy-data.mjs';
import { stageSetup, readPendingSetup, clearPendingSetup, backendIdle, frontendQueueIdle } from './lib/pending-setup.mjs';
import {
  BACKEND_HEALTH_TIMEOUT_MS,
  WEBUI_HEALTH_TIMEOUT_MS,
  backendHealthUrl,
  waitForHttp,
  webuiHealthUrl,
} from './lib/health.mjs';
import {
  DesktopLogger,
  createLogStream,
  ensureLogDirectory,
  resolveLogPaths,
} from './lib/logs.mjs';
import {
  APP_NAME,
  resolveConfigDirectory,
  resolveUserDataDirectory,
  resolveWorkspaceDirectory,
} from './lib/paths.mjs';
import { chooseServicePorts } from './lib/ports.mjs';
import { sweepOrphanedBackend } from './lib/orphan-process.mjs';
import { findMissingRuntimeFiles, loadRuntimeManifest } from './lib/runtime-manifest.mjs';
import {
  readSetupStatus,
  saveSetupConfiguration,
  validateSetupConfiguration,
  testSetupConnection,
  listSetupModels,
} from './lib/setup.mjs';
import {
  buildWebPreferences,
  decideNavigation,
  decideWindowOpen,
  parseActionUrl,
} from './lib/window-security.mjs';
import { ProcessSupervisor, ServiceExitError } from './services/supervisor.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_ICON_PATH = path.join(APP_ROOT, 'assets', 'icon.png');
const LOADING_PAGE_PATH = path.join(APP_ROOT, 'electron', 'ui', 'loading.html');
const SETUP_PAGE_PATH = path.join(APP_ROOT, 'electron', 'ui', 'setup.html');
const SETUP_PRELOAD_PATH = path.join(APP_ROOT, 'electron', 'preload', 'setup-preload.cjs');
const IS_DEV = !app.isPackaged;
const startupStarted = performance.now();
const desktopControlToken = randomUUID();
function markPhase(phase) {
  logger.info(`startup phase=${phase} elapsed_ms=${Math.round(performance.now() - startupStarted)}`);
}

const BACKEND_ARGS_TEMPLATE = Object.freeze(['-m', 'jw.desktop_server']);

/** 品牌图标：开发态 Electron 默认图标之外显式指定；打包态同时由 .icns/.ico 提供。 */
function appIconPath() {
  try {
    return fs.existsSync(APP_ICON_PATH) ? APP_ICON_PATH : undefined;
  } catch {
    return undefined;
  }
}

function applyApplicationIcon() {
  const icon = appIconPath();
  if (!icon) {
    logger.warn(`未找到应用图标：${APP_ICON_PATH}`);
    return;
  }
  if (process.platform === 'darwin') {
    try {
      app.dock?.setIcon(icon);
    } catch (error) {
      logger.warn(`设置 Dock 图标失败：${error?.message ?? error}`);
    }
  }
}

// 退出宽限期：给后端机会完成 lifespan 清理，宽限期后仍存活则对进程组 SIGKILL。
const TERMINATE_GRACE_MS = 10_000;
const QUIT_CLEANUP_TIMEOUT_MS = 20_000;
const FORCE_EXIT_DELAY_MS = 3_000;

// ---------------------------------------------------------------------------
// 基础路径：app.setName / setPath('userData') 必须在 ready 之前完成。
// ---------------------------------------------------------------------------

app.setName(APP_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId('com.jinwu.agent');
}

const paths = initialisePaths();
app.setPath('userData', paths.userDataDir);

const logPaths = resolveLogPaths(paths.userDataDir);
ensureLogDirectory(paths.userDataDir);

const logger = new DesktopLogger({ logPath: logPaths.desktop });

const state = {
  window: null,
  setupWindow: null,
  supervisor: null,
  runtime: null,
  ports: null,
  webuiUrl: null,
  backendLogStream: null,
  webuiLogStream: null,
  servicesReady: false,
  restarting: false,
  quitting: false,
  forceQuitStarted: false,
  cleanupPromise: null,
  crashHandlerRegistered: false,
  setupStatus: null,
  setupSchema: [],
  setupSaving: false,
  setupTest: null,
  pendingTimer: null,
  agentTimer: null,
  bridge: null,
};

process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
process.on('uncaughtException', (error) => {
  logger.error(`未捕获异常：${error?.stack ?? error}`);
});
process.on('unhandledRejection', (reason) => {
  logger.error(`未处理的 Promise 拒绝：${reason?.stack ?? reason}`);
});

// ---------------------------------------------------------------------------
// 单实例锁：已有实例时聚焦窗口并退出本实例。
// ---------------------------------------------------------------------------

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  logger.info('已有金乌实例在运行，本实例退出。');
  app.quit();
} else {
  registerSetupIpc();
  app.on('second-instance', () => {
    logger.info('检测到第二个实例启动请求，聚焦现有窗口。');
    focusWindow();
  });
  app.on('window-all-closed', () => {
    // macOS 惯例：关闭窗口不退出应用；点击 Dock 图标可重新创建窗口。
    // 其他平台保持“关闭即退出”，避免后台残留。
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
  app.on('activate', () => {
    void handleActivate();
  });
  app.on('web-contents-created', hardenWebContents);
  app.on('before-quit', handleBeforeQuit);
  app.on('will-quit', handleWillQuit);

  void app
    .whenReady()
    .then(bootstrap)
    .catch((error) => {
      logger.error(`初始化失败：${error?.message ?? error}`);
      void showErrorPage(error, { canRetry: false }).catch(() => {
        dialog.showErrorBox('金乌启动失败', String(error?.message ?? error));
      });
    });
}

// ---------------------------------------------------------------------------
// 初始化
// ---------------------------------------------------------------------------

function initialisePaths() {
  const homedir = os.homedir();
  try {
    return {
      userDataDir: resolveUserDataDirectory({
        platform: process.platform,
        homedir,
        env: process.env,
      }),
      workspaceDir: resolveWorkspaceDirectory({
        homedir,
        documentsDir:
          process.platform === 'win32' ? path.join(homedir, 'Documents') : undefined,
      }),
      platformError: null,
    };
  } catch (error) {
    // 非 mac/win 平台：仍然启动到可读错误页/对话框，而不是直接崩溃。
    return {
      userDataDir: app.getPath('userData'),
      workspaceDir: path.join(homedir, 'Documents', APP_NAME),
      platformError: error,
    };
  }
}

async function bootstrap() {
  logger.info(
    `金乌桌面外壳启动：Electron ${process.versions.electron}，宿主 ${process.platform}/${process.arch}，dev=${IS_DEV}`,
  );
  logger.info(`用户数据目录：${paths.userDataDir}`);
  logger.info(`默认工作区：${paths.workspaceDir}`);
  applyApplicationIcon();
  refreshMenu();
  await showLoadingPage();
  markPhase('window-visible');

  if (paths.platformError) {
    await showErrorPage(paths.platformError, { canRetry: false });
    return;
  }

  const runtime = loadRuntime();
  state.runtime = runtime;
  logger.info(`运行时清单：${runtime.manifestPath}`);
  logger.info(
    `运行时版本：python=${runtime.versions.python ?? '未知'} node=${runtime.versions.node ?? '未知'} ` +
      `jw=${runtime.versions.jw ?? '未知'} webui=${runtime.versions.webui ?? '未知'}`,
  );
  const missing = findMissingRuntimeFiles(runtime);
  if (missing.length > 0) {
    throw new Error(
      '运行时文件缺失，安装包可能不完整：\n' +
        missing.map((item) => `${item.field} → ${item.path}`).join('\n'),
    );
  }
  ensureWorkspaceDirectory(paths.workspaceDir);
  migrateLegacyData();
  await ensureDesktopBridge();

  const pending = readPendingSetup(paths.userDataDir);
  if (pending) {
    await saveSetupConfiguration({ ...setupOptions(), payload: pending });
    clearPendingSetup(paths.userDataDir);
  }

  const setupStatus = await getSetupStatus(runtime);
  state.setupStatus = setupStatus;
  state.setupSchema = Array.isArray(setupStatus.schema) ? setupStatus.schema : [];
  markPhase('configuration-ready');
  const subscriptionHome = path.join(resolveConfigDirectory(paths.userDataDir), 'jw', 'codex_runtime', 'chatgpt-home');
  if (!setupStatus.configured && !fs.existsSync(subscriptionHome)) {
    logger.info(`首次配置未完成，打开配置向导：${setupStatus.configPath}`);
    await showSetupWindow();
    return;
  }

  await showLoadingPage();
  await startServices({ reason: 'launch' });
}

/**
 * Check whether the configured provider has a usable credential. The Python
 * helper reads the same effective config as the backend (config.yaml + env).
 */
async function getSetupStatus(runtime) {
  const env = buildBackendEnvironment({
    runtime,
    workspaceDir: paths.workspaceDir,
    userDataDir: paths.userDataDir,
    backendPort: 6174,
    inheritedEnv: process.env,
  });
  return readSetupStatus({
    pythonPath: runtime.pythonPath,
    cwd: paths.workspaceDir,
    env,
  });
}

/** Secret-free setup status shared by the native window and the in-app settings. */
function serializeSetupStatus(status) {
  return {
    configured: Boolean(status.configured),
    provider: status.provider ?? null,
    model: status.model ?? null,
    configPath: status.configPath ?? null,
    schema: Array.isArray(status.schema) ? status.schema : [],
    hasCredential: status.hasCredential,
    credentialProviders: status.credentialProviders ?? [],
    customOpenAIAccounts: status.customOpenAIAccounts ?? [],
    defaultAccountId: status.defaultAccountId ?? null,
    reasoningEffort: status.reasoningEffort,
    agentModelOverrides: status.agentModelOverrides,
    proxyMode: status.proxyMode ?? 'env',
    proxyModeSource: status.proxyModeSource ?? 'config',
    proxyModeOverridden: status.proxyModeOverridden ?? false,
    proxyModeSourcePath: status.proxyModeSourcePath,
  };
}

// ---------------------------------------------------------------------------
// 桌面设置桥接：WebUI 的“设置 → 模型与 API”通过本机回环 HTTP 复用同一套
// 校验 / 暂存 / 重启逻辑，无需给渲染进程开放任何 Node 能力。
// ---------------------------------------------------------------------------

async function ensureDesktopBridge() {
  if (state.bridge) return state.bridge;
  try {
    state.bridge = await startDesktopBridge({ handler: handleBridgeRequest });
    logger.info(`桌面设置桥接已就绪：${state.bridge.url}`);
    return state.bridge;
  } catch (error) {
    logger.warn(`桌面设置桥接启动失败：${error?.message ?? error}`);
    return null;
  }
}

async function handleBridgeRequest({ path: requestPath, method, body }) {
  if (!state.runtime) {
    return { status: 503, body: { ok: false, error: '运行时尚未加载。' } };
  }
  if (requestPath === BRIDGE_MODELS_PATH) {
    if (method !== 'POST') {
      return { status: 405, body: { ok: false, error: 'Method not allowed.' } };
    }
    return listProviderModels(body);
  }
  if (method === 'GET') {
    const status = await getSetupStatus(state.runtime);
    state.setupStatus = status;
    state.setupSchema = Array.isArray(status.schema) ? status.schema : [];
    return { status: 200, body: { ok: true, ...serializeSetupStatus(status) } };
  }
  const result = await saveConfigurationFromPayload(body);
  const { httpStatus: _httpStatus, ...payload } = result;
  return { status: result.httpStatus ?? 200, body: payload };
}

/** Ask the provider's live API which models the current credential can use. */
async function listProviderModels(payload) {
  if (state.setupSaving || state.setupTest || state.restarting) {
    return { status: 409, body: { ok: false, error: '配置正在保存，请稍候。' } };
  }
  try {
    const result = await listSetupModels({ ...setupOptions(), payload });
    const models = Array.isArray(result.models) ? result.models : [];
    if (!models.length) {
      return { status: 502, body: { ok: false, error: '接口没有返回可用的对话模型。' } };
    }
    return {
      status: 200,
      body: {
        ok: true,
        provider:
          typeof result.provider === 'string' ? result.provider : payload?.provider ?? null,
        models,
      },
    };
  } catch (error) {
    const message = error?.message ?? '获取模型列表失败。';
    logger.warn(`获取在线模型失败：${message}`);
    const status = error?.code === 'TIMEOUT' ? 504 : 502;
    return { status, body: { ok: false, error: message } };
  }
}

async function saveConfigurationFromPayload(payload) {
  if (state.setupSaving || state.setupTest || state.restarting) {
    return { httpStatus: 409, ok: false, error: '配置正在保存，请稍候。' };
  }
  if (!state.runtime) {
    return { httpStatus: 503, ok: false, error: '运行时尚未加载，无法保存配置。' };
  }
  state.setupSaving = true;
  try {
    if (readPendingSetup(paths.userDataDir)) {
      return { httpStatus: 409, ok: false, error: '上一项配置正在等待应用，请稍后重新读取。' };
    }
    await validateSetupConfiguration({ ...setupOptions(), payload });
    stageSetup(paths.userDataDir, payload);
    const applied = await applyPendingSetup();
    if (!applied) {
      schedulePendingSetup();
      return { httpStatus: 200, ok: true, pending: true };
    }
    const result = state.setupStatus ?? {};
    const provider =
      typeof payload?.provider === 'string' ? payload.provider.trim() : '未知';
    logger.info(`连接设置已保存：provider=${provider}；开始应用。`);
    // Let the HTTP/IPC response reach the caller before the backend restarts.
    setTimeout(() => {
      void activateAfterSetup();
    }, 250);
    return {
      httpStatus: 200,
      ok: true,
      pending: false,
      provider: result.provider ?? provider,
      model: result.model ?? null,
      configPath: result.configPath ?? null,
    };
  } catch (error) {
    logger.warn(`连接设置保存失败：${error?.message ?? error}`);
    return { httpStatus: 400, ok: false, error: error?.message ?? String(error) };
  } finally {
    state.setupSaving = false;
  }
}

// ---------------------------------------------------------------------------
// 服务启动 / 重启
// ---------------------------------------------------------------------------

async function startServices({ reason = 'launch' } = {}) {
  if (state.restarting) {
    logger.warn('服务正在启动/重启，忽略重复请求。');
    return;
  }
  state.restarting = true;
  state.servicesReady = false;
  try {
    logger.info(`开始启动金乌服务（原因：${reason}）`);
    await showLoadingPage();
    await stopServices(`${reason}-restart`);

    const runtime = loadRuntime();
    state.runtime = runtime;
    logger.info(`运行时清单：${runtime.manifestPath}`);
    logger.info(
      `运行时版本：python=${runtime.versions.python ?? '未知'} node=${runtime.versions.node ?? '未知'} ` +
        `jw=${runtime.versions.jw ?? '未知'} webui=${runtime.versions.webui ?? '未知'}`,
    );

    const missing = findMissingRuntimeFiles(runtime);
    if (missing.length > 0) {
      throw new Error(
        '运行时文件缺失，安装包可能不完整：\n' +
          missing.map((item) => `${item.field} → ${item.path}`).join('\n'),
      );
    }

    ensureWorkspaceDirectory(paths.workspaceDir);

    const ports = await chooseServicePorts();
    state.ports = ports;
    logger.info(
      `端口选择：后端 ${ports.backendPort}（${ports.backendIsDefault ? '默认 6174' : '默认端口被占用，已顺延'}）；` +
        `前端 ${ports.webuiPort}（${ports.webuiIsDefault ? '默认 4716' : '默认端口被占用，已顺延'}）`,
    );

    const backendEnv = buildBackendEnvironment({
      runtime,
      workspaceDir: paths.workspaceDir,
      userDataDir: paths.userDataDir,
      backendPort: ports.backendPort,
      inheritedEnv: process.env,
    });
    backendEnv.JW_DESKTOP_CONTROL_TOKEN = desktopControlToken;
    backendEnv.JW_DASHSCOPE_MAX_RETRIES = '0';
    const webuiEnv = buildWebuiEnvironment({
      runtime,
      workspaceDir: paths.workspaceDir,
      userDataDir: paths.userDataDir,
      backendPort: ports.backendPort,
      webuiPort: ports.webuiPort,
      inheritedEnv: process.env,
    });
    const bridge = state.bridge ?? (await ensureDesktopBridge());
    if (bridge) {
      webuiEnv.JW_DESKTOP_BRIDGE_URL = bridge.url;
      webuiEnv.JW_DESKTOP_BRIDGE_TICKET = bridge.ticket;
    } else {
      logger.warn('桌面设置桥接不可用，应用内模型设置将只读。');
    }
    logEnvironmentSummary('后端', backendEnv);
    logEnvironmentSummary('前端', webuiEnv);
    const leakedSecretNames = Object.keys(webuiEnv).filter(isSecretEnvName).sort();
    if (leakedSecretNames.length > 0) {
      logger.error(`前端环境变量仍包含疑似密钥：${leakedSecretNames.join(', ')}`);
    }

    ensureSupervisor();
    state.backendLogStream = createLogStream(logPaths.backend);
    state.webuiLogStream = createLogStream(logPaths.webui);
    attachStreamErrorHandler(state.backendLogStream, logPaths.backend);
    attachStreamErrorHandler(state.webuiLogStream, logPaths.webui);

    state.supervisor.spawnService({
      name: 'backend',
      label: '后端',
      command: runtime.pythonPath,
      args: [
        ...BACKEND_ARGS_TEMPLATE,
        '--workdir',
        paths.workspaceDir,
        '--port',
        String(ports.backendPort),
      ],
      cwd: paths.workspaceDir,
      env: backendEnv,
      logStream: state.backendLogStream,
    });
    state.supervisor.spawnService({
      name: 'webui',
      label: '前端',
      command: runtime.nodePath,
      args: [runtime.webuiServerPath],
      cwd: path.dirname(runtime.webuiServerPath),
      env: webuiEnv,
      logStream: state.webuiLogStream,
    });

    logger.info('已并行启动后端与前端，开始健康检查…');
    await waitForServices(ports);

    state.servicesReady = true;
    markPhase('backend-api-ready');
    watchAgentReadiness();
    schedulePendingSetup();
    refreshMenu();
  } catch (error) {
    logger.error(`启动失败：${error?.message ?? error}`);
    await showErrorPage(error, { canRetry: true }).catch((pageError) => {
      logger.error(`展示错误页失败：${pageError?.message ?? pageError}`);
    });
    await stopServices('start-failed');
    refreshMenu();
  } finally {
    state.restarting = false;
  }
}

async function waitForServices(ports) {
  const abort = new AbortController();
  try {
    await Promise.all([
      waitForHttp({
        url: backendHealthUrl(ports.backendPort),
        timeoutMs: BACKEND_HEALTH_TIMEOUT_MS,
        label: '后端服务',
        signal: abort.signal,
        isAlive: () => state.supervisor?.isRunning('backend') ?? false,
      }),
      waitForHttp({
        url: webuiHealthUrl(ports.webuiPort),
        timeoutMs: WEBUI_HEALTH_TIMEOUT_MS,
        label: 'WebUI 前端',
        signal: abort.signal,
        isAlive: () => state.supervisor?.isRunning('webui') ?? false,
      }).then(async () => {
        if (abort.signal.aborted || state.quitting) return;
        state.webuiUrl = webuiHealthUrl(ports.webuiPort);
        const url = new URL(state.webuiUrl);
        if (!state.setupStatus?.configured) url.searchParams.set('view', 'settings');
        await createWindow().loadURL(url.href);
        markPhase('frontend-ready');
      }),
    ]);
  } catch (error) {
    abort.abort();
    throw error;
  }
}

async function stopServices(reason = 'shutdown') {
  clearTimeout(state.pendingTimer);
  clearTimeout(state.agentTimer);
  state.servicesReady = false;
  if (state.supervisor) {
    try {
      await state.supervisor.stopAll({ graceMs: TERMINATE_GRACE_MS });
      const leftover = state.supervisor.runningServiceNames();
      if (leftover.length > 0) {
        logger.error(`清理后仍有服务在运行：${leftover.join(', ')}`);
      } else {
        logger.info(`服务清理完成（${reason}）`);
      }
    } catch (error) {
      logger.error(`服务清理异常（${reason}）：${error?.message ?? error}`);
    }
  }
  await sweepLeftoverBackend(reason);
  await closeLogStreams();
}

/**
 * 兜底清理：若后端在启动或关闭时退出不完整，可能留下进程继续占用后端端口。
 * 仅在“我们独占的端口仍能访问 /ok，且监听者命令行标识为本端口的 Codex
 * runtime server”时才清理。
 */
async function sweepLeftoverBackend(reason) {
  const port = state.ports?.backendPort;
  if (!port) {
    return;
  }
  try {
    const result = await sweepOrphanedBackend({
      port,
      platform: process.platform,
      logger,
    });
    if (result.swept > 0) {
      logger.warn(
        `已在清理阶段（${reason}）兜底结束残留后端进程：${result.orphans.join(', ')}`,
      );
    }
  } catch (error) {
    logger.error(`兜底清理残留后端进程失败：${error?.message ?? error}`);
  }
}

function ensureSupervisor() {
  if (!state.supervisor) {
    state.supervisor = new ProcessSupervisor({
      platform: process.platform,
      logger,
    });
  }
  if (!state.crashHandlerRegistered) {
    state.supervisor.onUnexpectedExit((info) => {
      void handleServiceCrash(info).catch((error) => {
        logger.error(`崩溃处理失败：${error?.message ?? error}`);
      });
    });
    state.crashHandlerRegistered = true;
  }
}

async function handleServiceCrash(info) {
  if (state.quitting || state.restarting) {
    return;
  }
  state.restarting = true;
  state.servicesReady = false;
  try {
    const message =
      `${info.label}意外退出（code=${info.code ?? 'null'}, signal=${info.signal ?? 'null'}）。` +
      '服务已停止，可重试启动。';
    logger.error(message);
    await stopServices('crash');
    await showErrorPage(new ServiceExitError(message, info), { canRetry: true });
    refreshMenu();
  } finally {
    state.restarting = false;
  }
}

function logEnvironmentSummary(label, env) {
  const jwKeys = Object.keys(env)
    .filter((name) => name.startsWith('JW_') || name === 'XDG_CONFIG_HOME')
    .sort();
  logger.info(`${label}环境变量（仅 JW_* 名称）：${jwKeys.join(', ')}`);
}

function ensureWorkspaceDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true });
  logger.info(`工作区已就绪：${directory}`);
}

/**
 * 命令行版把记忆/知识库放在 `~/.jw`，桌面版用 `<userData>/data`。
 * 首次启动时把旧数据搬过来，否则「金乌记忆」和「LLM Wiki」面板会是空的。
 * 迁移本身绝不覆盖桌面版已有文件；失败只记日志，不阻塞启动。
 */
function migrateLegacyData() {
  try {
    const result = importLegacyData({
      userDataDir: paths.userDataDir,
      homedir: os.homedir(),
      env: process.env,
    });
    if (result.status === 'imported') {
      logger.info(
        `已从旧版数据目录导入 ${result.imported.length} 个文件：` +
          `${result.legacyDataDir} → ${result.dataDirectory}`,
      );
    } else if (result.status === 'failed') {
      logger.warn(
        `旧版数据导入未完成（下次启动会重试）：${result.failed.slice(0, 5).join('；')}`,
      );
    } else if (result.reason === 'already-imported' || result.reason === 'no-legacy-directory') {
      logger.info(`旧版数据导入：跳过（${result.reason}）`);
    }
  } catch (error) {
    logger.warn(`旧版数据导入失败（忽略）：${error?.stack ?? error}`);
  }
}

function loadRuntime() {
  return loadRuntimeManifest({
    env: process.env,
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    appRoot: APP_ROOT,
    expectedPlatform: process.platform,
    expectedArch: process.arch,
  });
}

// ---------------------------------------------------------------------------
// 首次配置向导
// ---------------------------------------------------------------------------

function registerSetupIpc() {
  ipcMain.handle('setup:get-status', (event) => {
    try {
      assertSetupSender(event);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    const status = state.setupStatus ?? {};
    return {
      ok: true,
      ...serializeSetupStatus(status),
      pending: Boolean(readPendingSetup(paths.userDataDir)),
    };
  });

  ipcMain.handle('setup:save', async (event, payload) => {
    try {
      assertSetupSender(event);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    if (state.setupSaving || state.setupTest || state.restarting) {
      return { ok: false, error: '配置正在保存，请稍候。' };
    }
    const result = await saveConfigurationFromPayload(payload);
    const { httpStatus: _httpStatus, ...response } = result;
    return response;
  });

  ipcMain.handle('setup:chatgpt', (event) => {
    assertSetupSender(event);
    if (state.setupStatus?.configured || state.setupSaving || state.setupTest || state.restarting || state.servicesReady) return;
    void activateAfterSetup();
  });

  ipcMain.handle('setup:cancel', (event) => {
    try {
      assertSetupSender(event);
    } catch (error) {
      return { ok: false, error: error.message };
    }
    state.setupTest?.abort();
    if (state.setupStatus?.configured || state.servicesReady) state.setupWindow?.close();
    else app.quit();
    return { ok: true };
  });

  ipcMain.handle('setup:test', async (event, payload) => {
    assertSetupSender(event);
    if (state.setupTest || state.setupSaving) return { ok: false, error: '另一个配置操作正在进行。' };
    const controller = new AbortController();
    state.setupTest = controller;
    try {
      return await testSetupConnection({ ...setupOptions(), payload, signal: controller.signal });
    } catch (error) {
      const route = state.setupStatus?.proxyModeOverridden
        ? state.setupStatus.proxyMode : payload?.proxy_mode ?? state.setupStatus?.proxyMode ?? 'env';
      return { ok: false, code: error.code, error: error.message, route,
        suggestion: error.code === 'TIMEOUT' ? '请检查网络和当前连接方式，然后重试。' : '' };
    } finally {
      if (state.setupTest === controller) state.setupTest = null;
    }
  });
  ipcMain.handle('setup:cancel-test', (event) => {
    assertSetupSender(event);
    state.setupTest?.abort();
    return { ok: true };
  });
}

function setupOptions() {
  return {
    pythonPath: state.runtime.pythonPath,
    cwd: paths.workspaceDir,
    env: buildBackendEnvironment({ runtime: state.runtime, workspaceDir: paths.workspaceDir,
      userDataDir: paths.userDataDir, backendPort: state.ports?.backendPort ?? 6174, inheritedEnv: process.env }),
  };
}

async function setMaintenance(enabled, modelChange = false) {
  const response = await fetch(`http://127.0.0.1:${state.ports.backendPort}/api/desktop-maintenance`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-jw-desktop-token': desktopControlToken },
    body: JSON.stringify({ enabled, modelChange }), signal: AbortSignal.timeout(modelChange ? 20000 : 3000),
  });
  if (!response.ok) throw new Error('后台暂时无法确认任务状态，配置等待应用。');
  return response.json();
}

async function applyPendingSetup() {
  const payload = readPendingSetup(paths.userDataDir);
  if (!payload) return false;
  let maintenanceHeld = false;
  let applied = false;
  try {
    if (state.supervisor?.isRunning('backend')) {
      if (!state.servicesReady) return false;
      const modelChange = payload.provider === 'custom-openai';
      if (modelChange && !await frontendQueueIdle(state.window?.webContents)) return false;
      maintenanceHeld = true;
      const gate = await setMaintenance(true, modelChange);
      if (gate.inFlight !== 0) return false;
      if (modelChange && !gate.modelChangeReady) return false;
      if (!modelChange && (!await frontendQueueIdle(state.window?.webContents) || !await backendIdle(`http://127.0.0.1:${state.ports.backendPort}`))) return false;
    }
    await saveSetupConfiguration({ ...setupOptions(), payload });
    clearPendingSetup(paths.userDataDir);
    state.setupStatus = await getSetupStatus(state.runtime);
    applied = true;
    return true;
  } catch (error) {
    logger.warn(`连接设置等待应用：${error?.message ?? error}`);
    return false;
  } finally {
    if (maintenanceHeld && !applied) await setMaintenance(false).catch(() => {});
  }
}

function schedulePendingSetup() {
  clearTimeout(state.pendingTimer);
  if (state.quitting || !readPendingSetup(paths.userDataDir)) return;
  state.pendingTimer = setTimeout(async () => {
    if (state.setupSaving || state.restarting) { schedulePendingSetup(); return; }
    state.setupSaving = true;
    try {
      if (await applyPendingSetup()) await activateAfterSetup();
    } finally {
      state.setupSaving = false;
      schedulePendingSetup();
    }
  }, 5000);
  state.pendingTimer.unref?.();
}

function watchAgentReadiness() {
  const check = async () => {
    if (state.quitting || !state.servicesReady) return;
    try {
      const response = await fetch(`http://127.0.0.1:${state.ports.backendPort}/api/runtime-status`, { signal: AbortSignal.timeout(3000) });
      const status = await response.json();
      if (status.canSend || status.agent?.state === 'failed') {
        markPhase(status.canSend ? 'main-agent-ready' : 'main-agent-failed');
        return;
      }
    } catch { /* The next probe can observe readiness after a transient delay. */ }
    state.agentTimer = setTimeout(check, 500);
  };
  void check();
}

function assertSetupSender(event) {
  const expectedUrl = pathToFileURL(SETUP_PAGE_PATH).href;
  const senderUrl = event.senderFrame?.url ?? '';
  const window = state.setupWindow;
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    !senderUrl.startsWith(expectedUrl)
  ) {
    throw new Error('拒绝非配置页面发起的配置请求');
  }
}

async function activateAfterSetup() {
  try {
    const setupWindow = state.setupWindow;
    state.setupWindow = null;
    if (setupWindow && !setupWindow.isDestroyed()) {
      setupWindow.close();
    }
    if (state.supervisor?.isRunning('webui') && state.webuiUrl) {
      await restartConfiguredBackend();
    } else {
      await startServices({ reason: 'configuration' });
    }
  } catch (error) {
    logger.error(`首次配置完成后启动失败：${error?.message ?? error}`);
    await showErrorPage(error, { canRetry: true });
  }
}

async function restartConfiguredBackend() {
  state.restarting = true;
  state.servicesReady = false;
  clearTimeout(state.agentTimer);
  try {
    await state.supervisor.stopService('backend', { graceMs: TERMINATE_GRACE_MS });
    await sweepLeftoverBackend('configuration');
    const env = { ...setupOptions().env, JW_DESKTOP_CONTROL_TOKEN: desktopControlToken,
      JW_DASHSCOPE_MAX_RETRIES: '0' };
    state.supervisor.spawnService({ name: 'backend', label: '后端', command: state.runtime.pythonPath,
      args: [...BACKEND_ARGS_TEMPLATE, '--workdir', paths.workspaceDir, '--port', String(state.ports.backendPort)],
      cwd: paths.workspaceDir, env, logStream: state.backendLogStream });
    await waitForHttp({ url: backendHealthUrl(state.ports.backendPort),
      timeoutMs: BACKEND_HEALTH_TIMEOUT_MS, label: '后端服务',
      isAlive: () => state.supervisor.isRunning('backend') });
    state.servicesReady = true;
    logger.info('连接设置已应用，后端已重启；界面和草稿保留。');
    watchAgentReadiness();
  } finally { state.restarting = false; }
}

async function showSetupWindow() {
  if (state.setupWindow && !state.setupWindow.isDestroyed()) {
    state.setupWindow.show();
    state.setupWindow.focus();
    return;
  }
  if (state.runtime) {
    state.setupStatus = await getSetupStatus(state.runtime);
    state.setupSchema = state.setupStatus.schema ?? [];
  }
  const window = new BrowserWindow({
    width: 720,
    height: 760,
    minWidth: 600,
    minHeight: 640,
    title: `${APP_NAME} · API 与连接设置`,
    backgroundColor: '#0d1117',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: SETUP_PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: IS_DEV,
    },
  });
  state.setupWindow = window;
  window.once('ready-to-show', () => {
    if (!window.isDestroyed()) window.show();
  });
  window.on('closed', () => {
    state.setupTest?.abort();
    if (state.setupWindow === window) state.setupWindow = null;
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(pathToFileURL(SETUP_PAGE_PATH).href)) {
      event.preventDefault();
    }
  });
  try {
    await window.loadFile(SETUP_PAGE_PATH);
    if (!window.isDestroyed() && !window.isVisible()) window.show();
  } catch (error) {
    logger.error(`加载首次配置页面失败：${error?.message ?? error}`);
    await showErrorPage(error, { canRetry: false });
  }
}

// ---------------------------------------------------------------------------
// 窗口与安全
// ---------------------------------------------------------------------------

function createWindow() {
  if (state.window && !state.window.isDestroyed()) {
    return state.window;
  }
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#0d1117',
    icon: appIconPath(),
    show: false,
    webPreferences: buildWebPreferences({ isDev: IS_DEV }),
  });
  state.window = window;
  window.once('ready-to-show', () => {
    if (!window.isDestroyed()) {
      window.show();
    }
  });
  window.on('closed', () => {
    if (state.window === window) {
      state.window = null;
    }
  });
  window.webContents.setWindowOpenHandler((details) => {
    const decision = decideWindowOpen(details.url);
    if (decision.openExternal) {
      void openExternalUrl(decision.openExternal);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    const action = parseActionUrl(url);
    if (action) {
      event.preventDefault();
      void handleDesktopAction(action);
      return;
    }
    const decision = decideNavigation({
      url,
      appUrls: state.webuiUrl ? [state.webuiUrl] : [],
    });
    if (!decision.allow) {
      event.preventDefault();
      if (decision.openExternal) {
        void openExternalUrl(decision.openExternal);
      }
    }
  });
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    logger.error(`渲染进程异常退出：${details?.reason ?? 'unknown'}`);
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  window.webContents.session.setPermissionCheckHandler(() => false);
  return window;
}

/** 对所有 webContents 应用同一套安全策略（兜底）。 */
function hardenWebContents(_event, contents) {
  contents.setWindowOpenHandler((details) => {
    const decision = decideWindowOpen(details.url);
    if (decision.openExternal) {
      void openExternalUrl(decision.openExternal);
    }
    return { action: 'deny' };
  });
}

async function openExternalUrl(url) {
  try {
    await shell.openExternal(url);
  } catch {
    logger.warn('打开外部链接失败。');
  }
}

/** 窗口当前是否停在 WebUI 上（用于避免 Dock 激活时无谓重载）。 */
function isWindowOnWebui(window) {
  if (!window || window.isDestroyed() || !state.webuiUrl) {
    return false;
  }
  const current = window.webContents.getURL();
  return Boolean(current) && current.startsWith(state.webuiUrl);
}

/**
 * 恢复/创建主窗口。
 *
 * macOS 点击 Dock 图标时窗口可能已被关闭，或刚由 createWindow() 创建（尚未加载
 * 任何页面）。这里只在“没有加载 WebUI”时加载，已在前台页面时绝不重载，避免丢失
 * 当前会话与滚动位置（问题：点击 Dock 跳到空白主页）。
 */
async function restoreMainWindow() {
  const window = createWindow();
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();

  if (isWindowOnWebui(window)) {
    return window;
  }
  if (state.servicesReady && state.webuiUrl) {
    try {
      await window.loadURL(state.webuiUrl);
    } catch (error) {
      logger.warn(`恢复窗口失败：${error?.message ?? error}`);
    }
    return window;
  }
  if (!window.webContents.getURL()) {
    await showLoadingPage();
  }
  return window;
}

function focusWindow() {
  const setupWindow = state.setupWindow;
  if (setupWindow && !setupWindow.isDestroyed()) {
    if (setupWindow.isMinimized()) setupWindow.restore();
    setupWindow.show();
    setupWindow.focus();
    return;
  }
  const window = state.window;
  if (!window || window.isDestroyed()) {
    void restoreMainWindow();
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
}

async function handleActivate() {
  if (state.setupWindow && !state.setupWindow.isDestroyed()) {
    state.setupWindow.show();
    state.setupWindow.focus();
    return;
  }
  // 尚未完成首次配置：回到配置向导，而不是空白主窗口。
  if (!state.setupStatus?.configured && !state.servicesReady) {
    showSetupWindow();
    return;
  }
  await restoreMainWindow();
}

// ---------------------------------------------------------------------------
// 加载页 / 错误页 / 桌面操作
// ---------------------------------------------------------------------------

async function showLoadingPage() {
  const window = createWindow();
  try {
    await window.loadFile(LOADING_PAGE_PATH);
  } catch (error) {
    logger.warn(`加载启动页失败：${error?.message ?? error}`);
  }
  if (!window.isDestroyed() && !window.isVisible()) {
    window.show();
  }
}

async function showErrorPage(error, { canRetry = true } = {}) {
  state.servicesReady = false;
  const window = createWindow();
  const details = [];
  if (state.ports) {
    details.push(
      `后端端口：${state.ports.backendPort}；前端端口：${state.ports.webuiPort}`,
    );
  }
  if (state.runtime) {
    details.push(
      `运行时：${state.runtime.platform}/${state.runtime.arch}；jw ${state.runtime.versions.jw ?? '未知'}；webui ${state.runtime.versions.webui ?? '未知'}`,
    );
  }
  if (error?.code) {
    details.push(`错误代码：${error.code}`);
  }
  const html = renderErrorPage({
    summary: error?.message ?? String(error),
    details,
    logFiles: {
      directory: logPaths.directory,
      backend: logPaths.backend,
      webui: logPaths.webui,
      desktop: logPaths.desktop,
    },
    // 不内嵌子进程原始日志：其中可能包含配置密钥，错误页只提供路径。
    isDev: IS_DEV,
    canRetry,
  });
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  await window.loadURL(dataUrl);
  if (!window.isDestroyed() && !window.isVisible()) {
    window.show();
  }
}

async function handleDesktopAction(action) {
  logger.info(`执行桌面操作：${action}`);
  switch (action) {
    case 'retry':
      await startServices({ reason: 'retry' });
      break;
    case 'quit':
      app.quit();
      break;
    case 'configure':
      await showSetupWindow();
      break;
    case 'open-logs':
      await openDirectory(logPaths.directory);
      break;
    case 'open-workspace':
      await openDirectory(paths.workspaceDir);
      break;
    default:
      logger.warn(`未知的桌面操作：${action}`);
  }
}

async function openDirectory(target) {
  try {
    const failure = await shell.openPath(target);
    if (failure) {
      logger.warn(`打开目录失败：${target}（${failure}）`);
    }
  } catch (error) {
    logger.warn(`打开目录失败：${target}（${error?.message ?? error}）`);
  }
}

// ---------------------------------------------------------------------------
// 菜单
// ---------------------------------------------------------------------------

function refreshMenu() {
  const template = buildApplicationMenu({
    isDev: IS_DEV,
    platform: process.platform,
    actions: {
      openSettings: () => { void showSetupWindow(); },
      reloadWindow: () => {
        const window = state.window;
        if (window && !window.isDestroyed()) {
          window.reload();
        }
      },
      restartServices: () => {
        void startServices({ reason: 'menu' });
      },
      openLogsDirectory: () => {
        void openDirectory(logPaths.directory);
      },
      openWorkspaceDirectory: () => {
        void openDirectory(paths.workspaceDir);
      },
    },
  });
  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } catch (error) {
    logger.error(`构建应用菜单失败：${error?.message ?? error}`);
  }
}

// ---------------------------------------------------------------------------
// 日志流
// ---------------------------------------------------------------------------

function attachStreamErrorHandler(stream, filePath) {
  stream?.on?.('error', (error) => {
    logger.error(`日志写入失败：${filePath}（${error?.message ?? error}）`);
  });
}

async function closeLogStreams() {
  const streams = [state.backendLogStream, state.webuiLogStream];
  state.backendLogStream = null;
  state.webuiLogStream = null;
  await Promise.all(
    streams.map(
      (stream) =>
        new Promise((resolve) => {
          if (!stream || stream.destroyed) {
            resolve();
            return;
          }
          stream.end(() => resolve());
        }),
    ),
  );
}

// ---------------------------------------------------------------------------
// 退出清理（幂等 + 超时 + 异常仍退出）
// ---------------------------------------------------------------------------

function handleBeforeQuit(event) {
  if (state.quitting) {
    return;
  }
  state.quitting = true;
  state.setupTest?.abort();
  clearTimeout(state.pendingTimer);
  clearTimeout(state.agentTimer);
  event.preventDefault();
  logger.info('收到退出请求，开始清理子进程…');

  const cleanup = cleanupForQuit();
  const timeout = new Promise((resolve) => {
    const timer = setTimeout(() => {
      logger.error(`退出清理超过 ${QUIT_CLEANUP_TIMEOUT_MS} ms，强制退出。`);
      resolve('timeout');
    }, QUIT_CLEANUP_TIMEOUT_MS);
    timer.unref?.();
  });

  void Promise.race([cleanup, timeout])
    .then(() => {
      logger.info('子进程清理结束，退出应用。');
    })
    .catch((error) => {
      logger.error(`退出清理失败（仍继续退出）：${error?.message ?? error}`);
    })
    .finally(() => {
      forceQuit();
    });
}

function cleanupForQuit() {
  if (!state.cleanupPromise) {
    state.cleanupPromise = (async () => {
      await stopServices('quit');
      await state.bridge?.close?.();
      state.bridge = null;
    })();
  }
  return state.cleanupPromise;
}

function forceQuit() {
  if (state.forceQuitStarted) {
    return;
  }
  state.forceQuitStarted = true;
  // 第二次 quit 会跳过 before-quit 的 preventDefault，正常进入 will-quit。
  app.quit();
  setTimeout(() => {
    logger.warn('退出流程未在预期时间内完成，强制退出进程。');
    app.exit(0);
  }, FORCE_EXIT_DELAY_MS);
}

function handleWillQuit() {
  logger.info('应用退出。');
  void logger.close();
}
