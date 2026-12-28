import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { AppLauncher } from '@capacitor/app-launcher';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import {
  API_BASE_STORAGE_KEY,
  DEFAULT_API_BASE_URL,
  DEFAULT_CHAT_MODEL,
  DEFAULT_CHAT_PATH,
  isConfiguredApiBase,
  normalizeApiBase,
  resolveApiUrl,
} from './api-base.js';
import { requestJson } from './api-client.js';
import { buildExternalAppUrl } from './external-app-links.js';
import { classifyProviderFailure, providerStatusHint, providerStatusLabel } from './provider-status.js';
import { containsSensitiveMemory, interpretMemoryCommand, readMemories } from './local-memory.js';
import { buildSpaceFrame } from './space-frame.js';
import {
  Activity, AlarmClock, AppWindow, ArrowRight, ArrowUpRight, BadgeCheck, BookOpen, Bookmark, Brain, Calculator, CalendarDays, Check, CloudSun, Focus,
  CheckCircle2, ChevronDown, Clock3, Command, Compass, ExternalLink,
  Eye, EyeOff, Globe2, Home, KeyRound, Laptop, LoaderCircle, LockKeyhole,
  Mic, MicOff, MousePointer2, Newspaper, Palette, Phone, Plane, Plus, RefreshCw, Search, Smartphone, Sun, Timer, Volume2,
  Send, Settings2, ShieldAlert, ShieldCheck, Sparkles, SquareArrowOutUpRight,
  Trash2, X, Zap,
} from 'lucide-react';

const API_TOKEN_KEY = 'giselle-browser-token';
const isNativeApp = () => Capacitor.isNativePlatform();
const backendUrl = (path) => resolveApiUrl(path, {
  native: isNativeApp(),
  baseUrl: localStorage.getItem(API_BASE_STORAGE_KEY) || '',
});
const SPACE_OPERATIONS = new Set(['sum', 'multiply', 'divide', 'per_person', 'currency_convert']);
const ACCENT_OPTIONS = [
  { id: 'sage', name: 'Sálvia', color: '#72836F', rgb: '114, 131, 111' },
  { id: 'violet', name: 'Violeta', color: '#A78BFA', rgb: '167, 139, 250' },
  { id: 'cyan', name: 'Ciano', color: '#22D3EE', rgb: '34, 211, 238' },
  { id: 'red', name: 'Vermelho', color: '#F87171', rgb: '248, 113, 113' },
  { id: 'amber', name: 'Âmbar', color: '#F59E0B', rgb: '245, 158, 11' },
  { id: 'green', name: 'Verde', color: '#34D399', rgb: '52, 211, 153' },
  { id: 'blue', name: 'Azul', color: '#60A5FA', rgb: '96, 165, 250' },
  { id: 'rose', name: 'Rosa', color: '#FB7185', rgb: '251, 113, 133' },
];
function readReminders() {
  try {
    const data = JSON.parse(localStorage.getItem('giselle-reminders') || '[]');
    if (!Array.isArray(data)) return [];
    return data.filter((item) => Number.isInteger(item.id) && typeof item.title === 'string' && item.title.length <= 160
      && Number.isFinite(item.at) && item.at > Date.now()).slice(0, 100);
  } catch { return []; }
}

function readSavedSpaces() {
  try {
    const saved = JSON.parse(localStorage.getItem('giselle-spaces') || '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((space) => space && typeof space.id === 'string' && typeof space.title === 'string'
      && typeof space.description === 'string' && Array.isArray(space.inputs) && space.inputs.length >= 2
      && space.inputs.length <= 8 && space.inputs.every((field) => field && typeof field.id === 'string' && typeof field.label === 'string')
      && space.formula && SPACE_OPERATIONS.has(space.formula.operation) && Array.isArray(space.formula.input_ids)
      && space.formula.input_ids.length >= 2 && space.formula.input_ids.length <= 8
      && space.formula.input_ids.every((id) => space.inputs.some((field) => field.id === id)));
  } catch { return []; }
}

const NAV_ITEMS = [
  { id: 'home', label: 'Chat', icon: Home },
  { id: 'browser', label: 'Navegador', icon: Globe2 },
  { id: 'spaces', label: 'Espaços', icon: AppWindow },
  { id: 'routine', label: 'Rotina', icon: AlarmClock },
];

const apiRequest = (path, options = {}, token = '') => requestJson(backendUrl(path), options, token);

function IconButton({ icon: Icon, label, onClick, className = '', disabled = false, title }) {
  return (
    <button className={`icon-button ${className}`} type="button" aria-label={label} title={title || label} onClick={onClick} disabled={disabled}>
      <Icon size={18} strokeWidth={1.8} />
    </button>
  );
}

function BrandMark({ small = false }) {
  return (
    <div className={`brand-mark ${small ? 'brand-mark-small' : ''}`} aria-hidden="true">
      <span className="brand-orbit orbit-one" />
      <span className="brand-orbit orbit-two" />
      <span className="brand-core">g</span>
    </div>
  );
}

function NavButton({ item, active, onClick, badge }) {
  const Icon = item.icon;
  return (
    <button className={`nav-item ${active ? 'nav-item-active' : ''}`} onClick={onClick} type="button" aria-current={active ? 'page' : undefined}>
      <span className="nav-icon"><Icon size={18} strokeWidth={1.8} /></span>
      <span>{item.label}</span>
      {badge > 0 && <span className="nav-badge">{badge}</span>}
    </button>
  );
}

function Toast({ toast, onClose }) {
  if (!toast) return null;
  return (
    <div className={`toast toast-${toast.kind || 'info'}`} role="status">
      {toast.kind === 'error' ? <ShieldAlert size={17} /> : <CheckCircle2 size={17} />}
      <span>{toast.message}</span>
      <button onClick={onClose} aria-label="Fechar aviso"><X size={15} /></button>
    </div>
  );
}

function EmptyState({ icon: Icon = Sparkles, title, description, action, onAction }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon size={22} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action && <button className="button button-secondary button-sm" onClick={onAction}>{action}<ArrowRight size={15} /></button>}
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState('home');
  const [token, setToken] = useState(() => sessionStorage.getItem(API_TOKEN_KEY) || '');
  const [tokenDraft, setTokenDraft] = useState(() => sessionStorage.getItem(API_TOKEN_KEY) || '');
  const [apiBaseInput, setApiBaseInput] = useState(() => localStorage.getItem(API_BASE_STORAGE_KEY) || '');
  const [showToken, setShowToken] = useState(false);
  const [health, setHealth] = useState('checking');
  const [providerStatus, setProviderStatus] = useState('unknown');
  const [browserStatus, setBrowserStatus] = useState(null);
  const [sessionId, setSessionId] = useState(() => {
    if (isNativeApp() && !localStorage.getItem(API_BASE_STORAGE_KEY)) return '';
    return sessionStorage.getItem('giselle-browser-session') || '';
  });
  const [snapshot, setSnapshot] = useState(null);
  const [url, setUrl] = useState('https://example.com');
  const [browserBusy, setBrowserBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [voiceListening, setVoiceListening] = useState(false);
  const [backgroundMode, setBackgroundMode] = useState(false);
  const [memories, setMemories] = useState(readMemories);
  const [reminders, setReminders] = useState(readReminders);
  const [accentId, setAccentId] = useState(() => ACCENT_OPTIONS.some((option) => option.id === localStorage.getItem('giselle-accent')) ? localStorage.getItem('giselle-accent') : 'sage');
  const [avatarMode, setAvatarMode] = useState(() => localStorage.getItem('giselle-avatar-mode') === 'humanoid' ? 'humanoid' : 'orb');
  const [focusMode, setFocusMode] = useState(() => localStorage.getItem('giselle-focus-mode') === 'true');
  const [spaces, setSpaces] = useState(readSavedSpaces);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [spacePrompt, setSpacePrompt] = useState('');
  const [spaceBusy, setSpaceBusy] = useState(false);
  const voiceRecognitionRef = useRef(null);
  const [isNewConversation, setIsNewConversation] = useState(true);
  const [messages, setMessages] = useState([]);
  const [selectedModel, setSelectedModel] = useState('openai');

  const AI_MODELS = [
    { id: 'openai', label: 'Giselle Turbo', model: 'openai', icon: Zap, description: 'Rápido e direto' },
    { id: 'llama', label: 'Giselle Raciocínio', model: 'llama', icon: Brain, description: 'Análise e lógica' },
    { id: 'mistral', label: 'Giselle Criativa', model: 'mistral', icon: Sparkles, description: 'Criatividade e texto' },
  ];
  const [approvals, setApprovals] = useState([]);
  const [approvalBusy, setApprovalBusy] = useState('');
  const [toast, setToast] = useState(null);
  const [showAccessibility, setShowAccessibility] = useState(false);
  const [markValues, setMarkValues] = useState({});
  const [viewing, setViewing] = useState('live');
  const chatScrollRef = useRef(null);
  const tokenInputRef = useRef(null);

  const notify = useCallback((message, kind = 'success') => {
    setToast({ message, kind });
    window.clearTimeout(notify.timer);
    notify.timer = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const callApi = useCallback((path, options) => apiRequest(path, options, token), [token]);

  const loadApprovals = useCallback(async () => {
    if (!token) return;
    try {
      const result = await callApi('/api/v1/browser/approvals');
      setApprovals(result.data.approvals || []);
    } catch (error) {
      if (error.status !== 401 && error.status !== 503) console.warn('Approval refresh failed', error);
    }
  }, [callApi, token]);

  const refreshBrowserStatus = useCallback(async () => {
    // Quando não há backend customizado, o app bate direto no provedor
    // público do Pollinations. Não há gateway intermediário para healthcheck:
    // consideramos o servidor ativo por padrão.
    if (!isConfiguredApiBase()) {
      setHealth('online');
    } else {
      try {
        const healthResponse = await fetch(backendUrl('/healthz'));
        setHealth(healthResponse.ok ? 'online' : 'offline');
      } catch {
        setHealth('offline');
      }
    }
    if (!token) {
      setBrowserStatus(null);
      return;
    }
    try {
      const result = await callApi('/api/v1/browser/status');
      setBrowserStatus(result.data);
    } catch (error) {
      setBrowserStatus(null);
      if (error.status === 401 || error.status === 503) setHealth((current) => current === 'offline' ? current : 'token-needed');
    }
  }, [callApi, token]);

  useEffect(() => { refreshBrowserStatus(); }, [refreshBrowserStatus]);
  useEffect(() => {
    if (!token) return undefined;
    loadApprovals();
    const timer = window.setInterval(loadApprovals, 12000);
    return () => window.clearInterval(timer);
  }, [token, loadApprovals]);
  useEffect(() => {
    if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [messages, chatBusy]);
  const saveApiBase = (event) => {
    event?.preventDefault();
    try {
      const normalized = normalizeApiBase(apiBaseInput);
      localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
      setApiBaseInput(normalized);
      notify('Servidor seguro guardado neste dispositivo.');
      refreshBrowserStatus();
    } catch (error) {
      notify(error.message || 'URL do servidor inválido.', 'error');
    }
  };

  const saveToken = async (event) => {
    event?.preventDefault();
    const value = tokenDraft.trim();
    if (value && value.length < 32) {
      notify('O token deve ter pelo menos 32 caracteres.', 'error');
      tokenInputRef.current?.focus();
      return;
    }
    if (value) sessionStorage.setItem(API_TOKEN_KEY, value);
    else sessionStorage.removeItem(API_TOKEN_KEY);
    setToken(value);
    notify(value ? 'Token guardado apenas nesta sessão do navegador.' : 'Token removido desta sessão.', 'success');
  };

  const forgetToken = async () => {
    if (sessionId && token) {
      try {
        await apiRequest(`/api/v1/browser/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }, token);
      } catch { /* The session may already have expired. */ }
    }
    sessionStorage.removeItem(API_TOKEN_KEY);
    sessionStorage.removeItem('giselle-browser-session');
    setToken('');
    setTokenDraft('');
    setSessionId('');
    setSnapshot(null);
    setBrowserStatus(null);
    setApprovals([]);
    notify('Acesso desconectado neste dispositivo.');
  };

  const createBrowserSession = async (event) => {
    event?.preventDefault();
    if (!token) { setActiveTab('settings'); notify('Adicione o token do navegador nas configurações.', 'error'); return; }
    setBrowserBusy(true);
    try {
      const result = await callApi('/api/v1/browser/sessions', {
        method: 'POST', body: JSON.stringify({ initial_url: url.trim() || undefined }),
      });
      const newId = result.data.session_id;
      setSessionId(newId);
      sessionStorage.setItem('giselle-browser-session', newId);
      await captureSnapshot(newId);
      await refreshBrowserStatus();
      notify('Navegador conectado e sessão isolada criada.');
    } catch (error) {
      notify(error.message || 'Não foi possível iniciar o navegador.', 'error');
    } finally {
      setBrowserBusy(false);
    }
  };

  const captureSnapshot = useCallback(async (forSession = sessionId) => {
    if (!forSession || !token) return;
    setBrowserBusy(true);
    try {
      const result = await callApi(`/api/v1/browser/sessions/${encodeURIComponent(forSession)}/snapshot?include_screenshot=true`);
      setSnapshot(result.data);
      setMarkValues({});
    } catch (error) {
      notify(error.message || 'Falha ao atualizar a página.', 'error');
      if (error.status === 404 || error.status === 410) {
        setSessionId('');
        sessionStorage.removeItem('giselle-browser-session');
      }
    } finally {
      setBrowserBusy(false);
    }
  }, [callApi, notify, sessionId, token]);

  const navigateBrowser = async (event) => {
    event?.preventDefault();
    if (!sessionId) return createBrowserSession();
    setBrowserBusy(true);
    try {
      await callApi(`/api/v1/browser/sessions/${encodeURIComponent(sessionId)}/navigate`, {
        method: 'POST', body: JSON.stringify({ url: url.trim() }),
      });
      await captureSnapshot(sessionId);
    } catch (error) {
      notify(error.message || 'A navegação não foi concluída.', 'error');
    } finally {
      setBrowserBusy(false);
    }
  };

  const runBrowserAction = async (payload) => {
    if (!sessionId) { notify('Crie primeiro uma sessão de navegador.', 'error'); return; }
    setBrowserBusy(true);
    try {
      const result = await callApi(`/api/v1/browser/sessions/${encodeURIComponent(sessionId)}/actions`, {
        method: 'POST', body: JSON.stringify(payload),
      });
      if (result.data.approval_required) {
        setApprovals((current) => [result.data.approval, ...current.filter((item) => item.id !== result.data.approval.id)]);
        notify('Ação importante enviada para aprovação.', 'success');
        setActiveTab('approvals');
      } else {
        notify('Ação executada.');
        await captureSnapshot(sessionId);
      }
    } catch (error) {
      notify(error.message || 'A ação não foi concluída.', 'error');
    } finally {
      setBrowserBusy(false);
    }
  };

  const decideApproval = async (approval, approved) => {
    setApprovalBusy(approval.id);
    try {
      const result = await callApi(`/api/v1/browser/approvals/${encodeURIComponent(approval.id)}/decision`, {
        method: 'POST', body: JSON.stringify({ approved }),
      });
      setApprovals((current) => current.filter((item) => item.id !== approval.id));
      if (approved && result.data.executed) {
        notify('Ação aprovada e executada.');
        if (approval.session_id === sessionId) await captureSnapshot(sessionId);
      } else {
        notify('Ação recusada; nada foi executado.');
      }
      await loadApprovals();
    } catch (error) {
      notify(error.message || 'Não foi possível processar a aprovação.', 'error');
      await loadApprovals();
    } finally {
      setApprovalBusy('');
    }
  };

  /**
   * Executa uma requisição com timeout. Se exceder, rejeita com um erro de timeout.
   */
  const withTimeout = async (promise, ms) => {
    const timeout = new Promise((_, reject) =>
      window.setTimeout(() => reject(new Error(`Tempo esgotado (${ms}ms)`)), ms)
    );
    return Promise.race([promise, timeout]);
  };

  /**
   * Chama o provedor direto (Pollinations) para um modelo específico.
   * Tenta o endpoint OpenAI compatível e, se falhar, o endpoint simples.
   */
  /** Rejeita respostas que contenham HTML (ex: Cloudflare challenge, páginas de erro). */
  const looksLikeHtml = (text) => {
    const t = (text || '').trim();
    return t.startsWith('<') || t.startsWith('<!DOCTYPE') || /<\/?html\b/i.test(t) || /cf-browser-verification/i.test(t);
  };

  /** Valida que o texto retornado pela IA é legível (não HTML, não vazio). */
  const validateAiResponse = (text) => {
    if (!text || typeof text !== 'string') throw new Error('O provedor não retornou texto.');
    if (looksLikeHtml(text)) throw new Error('O provedor retornou uma página de bloqueio/HTML em vez de texto.');
    if (text.trim().length === 0) throw new Error('O provedor retornou uma resposta vazia.');
    return text;
  };

  const callModelDirect = async (model, chatPayload) => {
    const baseUrl = DEFAULT_API_BASE_URL.endsWith('/') ? DEFAULT_API_BASE_URL.slice(0, -1) : DEFAULT_API_BASE_URL;

    const payload = { ...chatPayload, model };

    // Tentativa 1: endpoint OpenAI compatível
    try {
      const result = await withTimeout(
        apiRequest(DEFAULT_CHAT_PATH, { method: 'POST', body: JSON.stringify(payload) }),
        10000
      );
      // Validar resposta do endpoint OpenAI
      if (result.data && result.data.choices && result.data.choices[0]?.message?.content) {
        validateAiResponse(result.data.choices[0].message.content);
      }
      return result;
    } catch (openAIError) {
      // Tentativa 2: endpoint simples do Pollinations
      try {
        const simplePayload = {
          messages: chatPayload.messages,
          model,
          seed: 42,
        };
        const { CapacitorHttp } = await import('@capacitor/core');
        const capResponse = await CapacitorHttp.post({
          url: `${baseUrl}/`,
          headers: { 'Content-Type': 'application/json' },
          data: JSON.stringify(simplePayload),
        });
        const text = typeof capResponse.data === 'string' ? capResponse.data : JSON.stringify(capResponse.data);
        validateAiResponse(text);
        return { data: text, status: capResponse.status };
      } catch {
        throw openAIError;
      }
    }
  };

  /**
   * Chama o provedor direto (Pollinations) com fallback em cascata.
   * Se o modelo selecionado demorar mais de 10s ou retornar erro, tenta o próximo modelo disponível.
   */
  const callDirectProvider = async (chatPayload) => {
    const modelOrder = [selectedModel, ...AI_MODELS.map((m) => m.id).filter((id) => id !== selectedModel)];
    const errors = [];

    for (const modelId of modelOrder) {
      const modelConfig = AI_MODELS.find((m) => m.id === modelId);
      const modelName = modelConfig?.model || modelId;
      try {
        const result = await callModelDirect(modelName, chatPayload);
        // Se chegou aqui, algum modelo respondeu: atualiza o modelo selecionado para o que funcionou
        if (modelId !== selectedModel) setSelectedModel(modelId);
        return result;
      } catch (error) {
        errors.push({ model: modelId, error });
        continue;
      }
    }

    // Todos os modelos falharam: lança o primeiro erro
    throw errors[0]?.error || new Error('Todos os modelos de IA falharam.');
  };

  const MAX_INPUT_CHARS = 4000;
  const MAX_CONTEXT_CHARS = 8000;

  /** Trunca o histórico de conversa respeitando um orçamento de caracteres,
   * preservando sempre a mensagem de sistema (primeira) e a última mensagem do usuário. */
  const truncateContext = (messages) => {
    const nonPending = messages.filter((m) => !m.pending && !m.localOnly);
    if (nonPending.length <= 2) return nonPending.map(({ role, content: text }) => ({ role, content: text }));

    // Sempre inclui a última mensagem do usuário e o sistema (se houver)
    const lastUserIdx = nonPending.findLastIndex((m) => m.role === 'user');
    const keep = new Set([lastUserIdx]);
    let budget = MAX_CONTEXT_CHARS;
    const last = nonPending[lastUserIdx];
    budget -= (last.content || '').length;

    // Volta no histórico até esgotar o orçamento
    for (let i = lastUserIdx - 1; i >= 0 && budget > 0; i--) {
      const m = nonPending[i];
      const len = (m.content || '').length;
      if (len <= budget) {
        keep.add(i);
        budget -= len;
      } else {
        break;
      }
    }

    return [...keep]
      .sort((a, b) => a - b)
      .map((i) => ({ role: nonPending[i].role, content: nonPending[i].content }));
  };

  const sendMessage = async (event) => {
    event?.preventDefault();
    const content = chatInput.trim();
    if (!content) return;
    if (content.length > MAX_INPUT_CHARS) {
      notify(`Mensagem muito longa (máx. ${MAX_INPUT_CHARS} caracteres). Encurte e tente novamente.`, 'error');
      return;
    }
    if (chatBusy) {
      notify('Aguarde a Giselle terminar de responder antes de enviar outra mensagem.', 'info');
      return;
    }
    // Preserve o texto do usuário no campo de input para possível reenvio após falha
    const pendingUserText = content;
    const userMessage = { id: crypto.randomUUID(), role: 'user', content };
    const assistantId = crypto.randomUUID();
    const prior = truncateContext(messages);
    setIsNewConversation(false);
    setMessages((current) => [...current, userMessage, {
      id: assistantId, role: 'assistant', content: '', pending: true,
      activity: [
        { label: 'Pedido recebido pelo cockpit', status: 'done' },
        { label: 'Aguardando resposta do serviço solicitado', status: 'active' },
      ],
    }]);
    setChatInput('');
    setChatBusy(true);
    const memoryAction = interpretMemoryCommand(content, memories);
    if (memoryAction) {
      if (memoryAction.type === 'save') setMemories((current) => [{ id: crypto.randomUUID(), note: memoryAction.note, createdAt: Date.now() }, ...current].slice(0, 50));
      if (memoryAction.type === 'delete') setMemories((current) => current.filter((item) => !memoryAction.ids.includes(item.id)));
      if (memoryAction.type === 'clear') setMemories([]);
      setMessages((current) => current.map((message) => message.id === userMessage.id ? { ...message, localOnly: true } : message.id === assistantId ? { ...message, content: memoryAction.reply, pending: false, localOnly: true, activity: [{ label: 'Comando de memória reconhecido localmente', status: 'done' }, { label: memoryAction.type === 'blocked' ? 'Conteúdo sensível não foi armazenado' : 'Nenhum texto de memória enviado à IA', status: memoryAction.type === 'blocked' ? 'failed' : 'done' }] } : message));
      setChatBusy(false);
      return;
    }
    if (/\b(?:crie|criar|monte|montar|fa[cç]a|fazer)\b.{0,100}\b(?:espa[cç]o|mini.?app|calculadora|ferramenta)\b/i.test(content)) {
      if (!token) {
        setActiveTab('settings');
        setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: 'Para gerar um Espaço, primeiro configure o BROWSER_API_TOKEN nas configurações.', pending: false, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, { label: 'Token necessário; nenhum pedido foi enviado', status: 'failed' }] } : message));
        setChatBusy(false);
        return;
      }
      setActiveTab('spaces');
      setSpacePrompt(content);
      setSpaceBusy(true);
      try {
        if (spaces.length >= 50) throw new Error('Limite de 50 Espaços por dispositivo atingido.');
        const result = await apiRequest('/api/v1/spaces/generate', { method: 'POST', body: JSON.stringify({ prompt: content }) }, token);
        const space = { id: result.data.space_id, ...result.data.app };
        setSpaces((current) => [space, ...current]);
        setSelectedSpaceId(space.id);
        setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: `Espaço “${space.title}” criado e salvo neste dispositivo. Abra a aba Espaços para usar.`, pending: false, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, { label: 'Especificação gerada e validada pelo servidor', status: 'done' }, { label: 'Espaço salvo neste dispositivo', status: 'done' }] } : message));
        notify('Mini-app criado a partir da sua ordem.');
      } catch (error) {
        setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: `Não consegui criar o Espaço. ${error.message}`, pending: false, failed: true, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, { label: 'Geração ou validação do Espaço falhou', status: 'failed' }] } : message));
        notify(error.message || 'Não foi possível criar o mini-app.', 'error');
      } finally {
        setChatBusy(false);
        setSpaceBusy(false);
      }
      return;
    }
    try {
      const useDirectProvider = !isConfiguredApiBase();
      const chatPayload = {
        model: useDirectProvider ? DEFAULT_CHAT_MODEL : 'qwen-coder',
        messages: [
          { role: 'system', content: 'Você é Giselle, uma assistente concisa, útil e cuidadosa. Responda em português claro. Nunca afirme que realizou ações na web que não foram executadas. Solicite aprovação humana antes de compras, pagamentos ou reservas.' },
          ...prior,
          { role: 'user', content },
        ],
        temperature: 0.65,
        max_tokens: 900,
      };
      let result;
      let taskUsed = false;
      if (backgroundMode && token) {
        taskUsed = true;
        result = await apiRequest('/api/v1/tasks', { method: 'POST', body: JSON.stringify(chatPayload) }, token);
        const taskId = result.data.task_id;
        setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, activity: [{ label: 'Tarefa aceite pela fila remota', status: 'done' }, { label: 'Processamento continua no servidor; aguardar resultado', status: 'active' }] } : message));
        const deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
          await new Promise((resolve) => window.setTimeout(resolve, 1800));
          result = await apiRequest(`/api/v1/tasks/${encodeURIComponent(taskId)}`, {}, token);
          if (result.data.status === 'completed') { result = { data: result.data.result }; break; }
          if (result.data.status === 'failed') throw new Error(result.data.error || 'A tarefa remota falhou.');
        }
        if (result.data?.status && result.data.status !== 'completed') throw new Error('A tarefa continua na fila remota. Volte a enviar a solicitação quando o servidor estiver disponível.');
      } else {
        result = await callDirectProvider(chatPayload);
      }
      const answer = result.data?.choices?.[0]?.message?.content || result.data || 'Não recebi texto do provedor. Tente novamente.';
      setProviderStatus('online');
      const redactions = result.data?.giselle_safety?.redactions || 0;
      if (redactions > 0) notify(`${redactions} dado(s) sensível(is) foram ocultados no limite de IA.`, 'success');
      setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: answer, pending: false, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, ...(taskUsed ? [{ label: 'Processada pela fila remota', status: 'done' }] : [{ label: 'Gateway Pollinations respondeu', status: 'done' }]), { label: 'Resposta adicionada à conversa', status: 'done' }] } : message));
    } catch (error) {
      setProviderStatus(classifyProviderFailure(error));
      // Preserve o texto do usuário no campo de input para reenvio rápido
      setChatInput(pendingUserText);
      setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: `Não consegui falar com a IA agora. ${error.message}`, pending: false, failed: true, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, { label: 'Não foi possível obter resposta do gateway', status: 'failed' }] } : message));
    } finally {
      setChatBusy(false);
    }
  };

  useEffect(() => {
    try { localStorage.setItem('giselle-spaces', JSON.stringify(spaces)); } catch { notify('Armazenamento local cheio; exporte ou remova alguns Espaços.', 'error'); }
  }, [spaces, notify]);
  useEffect(() => { try { localStorage.setItem('giselle-memories', JSON.stringify(memories)); } catch { notify('Armazenamento local cheio; remova algumas lembranças.', 'error'); } }, [memories, notify]);
  useEffect(() => { try { localStorage.setItem('giselle-reminders', JSON.stringify(reminders)); } catch { notify('Armazenamento local cheio; remova alguns lembretes.', 'error'); } }, [reminders, notify]);
  useEffect(() => {
    const accent = ACCENT_OPTIONS.find((option) => option.id === accentId) || ACCENT_OPTIONS[0];
    document.documentElement.style.setProperty('--primary', accent.color);
    document.documentElement.style.setProperty('--accent-rgb', accent.rgb);
    localStorage.setItem('giselle-accent', accent.id);
  }, [accentId]);
  useEffect(() => { localStorage.setItem('giselle-avatar-mode', avatarMode); }, [avatarMode]);
  useEffect(() => {
    document.documentElement.classList.toggle('focus-mode', focusMode);
    localStorage.setItem('giselle-focus-mode', String(focusMode));
  }, [focusMode]);

  useEffect(() => () => {
    try { voiceRecognitionRef.current?.abort(); } catch { /* Recognition may already have ended. */ }
  }, []);

  const toggleVoiceDictation = async () => {
    if (voiceListening) {
      try {
        if (isNativeApp()) await SpeechRecognition.stop();
        else voiceRecognitionRef.current?.stop();
      } catch { /* Recognition may already have stopped. */ }
      setVoiceListening(false);
      return;
    }
    if (isNativeApp()) {
      try {
        const permission = await SpeechRecognition.requestPermissions();
        if (permission.speechRecognition !== 'granted') throw new Error('Permissão de microfone não concedida.');
        const available = await SpeechRecognition.available();
        if (!available.available) throw new Error('Não há serviço de reconhecimento de voz instalado no Android.');
        setVoiceListening(true);
        const result = await SpeechRecognition.start({ language: 'pt-PT', maxResults: 1, prompt: 'Fale com a Giselle', partialResults: false, popup: true });
        const transcript = result.matches?.[0]?.trim();
        if (transcript) setChatInput((current) => `${current}${current ? ' ' : ''}${transcript}`);
      } catch (error) {
        notify(error.message || 'Ditado nativo indisponível. Verifique o microfone e o serviço de voz Android.', 'error');
      } finally { setVoiceListening(false); }
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) { notify('Ditado por voz não está disponível neste navegador. Você ainda pode digitar.', 'error'); return; }
    const recognition = new Recognition();
    voiceRecognitionRef.current = recognition;
    recognition.lang = 'pt-PT'; recognition.interimResults = false; recognition.maxAlternatives = 1;
    recognition.onresult = (event) => { const transcript = event.results?.[0]?.[0]?.transcript?.trim(); if (transcript) setChatInput((current) => `${current}${current ? ' ' : ''}${transcript}`); };
    recognition.onerror = (event) => { if (event.error !== 'aborted' && event.error !== 'no-speech') notify(`Ditado indisponível: ${event.error}`, 'error'); };
    recognition.onend = () => { setVoiceListening(false); voiceRecognitionRef.current = null; };
    try { recognition.start(); setVoiceListening(true); } catch { notify('Não foi possível iniciar o microfone. Verifique a permissão do navegador.', 'error'); }
  };

  const speakMessage = async (text) => {
    try {
      if (isNativeApp()) await TextToSpeech.speak({ text: text.slice(0, 4000), lang: 'pt-PT', rate: 1, pitch: 1, volume: 1 });
      else if ('speechSynthesis' in window) { window.speechSynthesis.cancel(); window.speechSynthesis.speak(new SpeechSynthesisUtterance(text)); }
      else notify('Leitura em voz alta não disponível neste dispositivo.', 'error');
    } catch { notify('Não foi possível reproduzir a resposta. Verifique o mecanismo de voz do dispositivo.', 'error'); }
  };

  const createSpace = async (event) => {
    event?.preventDefault();
    if (spaces.length >= 50) { notify('Limite de 50 Espaços por dispositivo atingido.', 'error'); return; }
    const prompt = spacePrompt.trim();
    if (!prompt || spaceBusy) return;
    setSpaceBusy(true);
    try {
      if (!token) { navTo('settings'); throw new Error('Configure o BROWSER_API_TOKEN antes de gerar um Espaço.'); }
      const result = await apiRequest('/api/v1/spaces/generate', {
        method: 'POST',
        body: JSON.stringify({ prompt }),
      }, token);
      const space = { id: result.data.space_id, ...result.data.app };
      setSpaces((current) => [space, ...current]);
      setSelectedSpaceId(space.id);
      setSpacePrompt('');
      notify('Mini-app criado e salvo neste dispositivo.');
    } catch (error) {
      notify(error.message || 'Não foi possível criar o mini-app.', 'error');
    } finally {
      setSpaceBusy(false);
    }
  };

  const createExpenseSpace = () => {
    if (spaces.length >= 50) { notify('Limite de 50 Espaços por dispositivo atingido.', 'error'); return; }
    const id = `local-${crypto.randomUUID()}`;
    const app = {
      id,
      title: 'Divisor de despesas de viagem',
      description: 'Calcule a parte de cada pessoa de forma rápida.',
      inputs: [
        { id: 'total', label: 'Total da despesa (MZN)', initial_value: 0 },
        { id: 'people', label: 'Número de pessoas', initial_value: 1 },
      ],
      formula: { operation: 'per_person', input_ids: ['total', 'people'] },
      result_label: 'Valor por pessoa (MZN)',
    };
    setSpaces((current) => [app, ...current]);
    setSelectedSpaceId(id);
    notify('Calculadora criada localmente.');
  };

  const deleteSpace = (spaceId) => {
    setSpaces((current) => current.filter((space) => space.id !== spaceId));
    localStorage.removeItem(`giselle-space-data:${spaceId}`);
    if (selectedSpaceId === spaceId) setSelectedSpaceId('');
    notify('Mini-app removido deste dispositivo.');
  };

  const viewApprovalScreen = async (approval) => {
    setActiveTab('browser');
    setViewing('screenshot');
    setSessionId(approval.session_id);
    sessionStorage.setItem('giselle-browser-session', approval.session_id);
    await captureSnapshot(approval.session_id);
  };

  const navTo = (id) => setActiveTab(id);

  const activeLabel = useMemo(() => [...NAV_ITEMS, { id: 'approvals', label: 'Aprovações' }, { id: 'settings', label: 'Configurações' }].find((item) => item.id === activeTab)?.label || 'Cockpit', [activeTab]);
  const connectionLabel = health === 'online' ? 'API ativa' : health === 'checking' ? 'A ligar…' : health === 'token-needed' ? 'Token necessário' : 'API offline';
  const agentAccent = ACCENT_OPTIONS.find((option) => option.id === accentId)?.color || ACCENT_OPTIONS[0].color;

  return (
    <div className={`app-shell ${focusMode ? 'focus-mode' : ''}`}>
      <div className="ambient ambient-a" />
      <div className="ambient ambient-b" />
      <aside className="sidebar">
        <div className="brand-lockup">
          <BrandMark />
          <div><strong>giselle</strong><span>ASSISTENTE PESSOAL</span></div>
        </div>
        <div className="side-label">SEU ESPAÇO</div>
        <nav className="desktop-nav" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => <NavButton key={item.id} item={item} active={activeTab === item.id} onClick={() => navTo(item.id)} badge={item.id === 'approvals' ? approvals.length : 0} />)}
          <NavButton item={{ id: 'settings', label: 'Configurações', icon: Settings2 }} active={activeTab === 'settings'} onClick={() => navTo('settings')} />
        </nav>
        <div className="sidebar-spacer" />
        <div className="side-status-card">
          <div className="status-card-top"><span className={`status-dot ${health === 'online' ? 'is-live' : ''}`} /><span>{connectionLabel}</span><Activity size={14} /></div>
          <div className="status-card-line"><span>Servidor</span><span className="status-value">{health === 'online' ? 'Conectado' : health === 'checking' ? 'A verificar' : 'Indisponível'}</span></div>
          <div className="status-card-line"><span>Navegador</span><span className="status-value">{browserStatus?.started ? 'Ativo' : 'Sob demanda'}</span></div>
          <p>Veja o estado da ligação e da sessão remota.</p>
        </div>
        <button className="device-chip" onClick={() => navTo('settings')} type="button">
          <div className="device-icon"><Laptop size={17} /></div>
          <span><strong>Este dispositivo</strong><small>{isNativeApp() ? 'APLICAÇÃO ANDROID' : 'APLICAÇÃO WEB'}</small></span>
          <ChevronDown size={15} />
        </button>
        <div className="sidebar-footer">GISSELLE <span>v0.3.0</span></div>
      </aside>

      <main className="main-shell">
        <header className="topbar">
          <button className="mobile-brand" onClick={() => navTo('home')} aria-label="Ir ao cockpit"><BrandMark small /><span>giselle</span></button>
          <div className="breadcrumb"><span>GISSELLE</span><ArrowRight size={13} /><strong>{activeLabel}</strong></div>
          <div className="topbar-actions">
            <div className={`system-pill ${health === 'online' ? 'system-pill-live' : ''}`}><span className="status-dot" />{connectionLabel}</div>
            <button className="approval-topbar-button" onClick={() => navTo('approvals')} type="button"><ShieldCheck size={15} /><span>Aprovações</span>{approvals.length > 0 && <i>{approvals.length}</i>}</button>
            <button className="topbar-avatar" onClick={() => navTo('settings')} aria-label="Configurações"><span>G</span></button>
          </div>
        </header>

        <div className="main-content">
          {isNativeApp() && !localStorage.getItem(API_BASE_STORAGE_KEY) && activeTab === 'home' && <button className="api-config-banner" type="button" onClick={() => navTo('settings')}><Globe2 size={16} /><span><strong>Servidor padrão em uso</strong><small>Mensagens são encaminhadas ao gateway público; configure seu próprio backend nas configurações.</small></span><ArrowRight size={15} /></button>}
          {activeTab === 'home' && (
            <HomeView
              messages={messages} input={chatInput} setInput={setChatInput} onSubmit={sendMessage}
              isNewConversation={isNewConversation} setIsNewConversation={setIsNewConversation}
              busy={chatBusy} chatScrollRef={chatScrollRef} onNavigate={navTo} approvals={approvals} token={token}
              onApprovalDecision={decideApproval} approvalBusy={approvalBusy} onViewApproval={viewApprovalScreen}
              health={health} providerStatus={providerStatus} browserStatus={browserStatus} onRefresh={refreshBrowserStatus}
              onVoice={toggleVoiceDictation} voiceListening={voiceListening} backgroundMode={backgroundMode} setBackgroundMode={setBackgroundMode} onSpeak={speakMessage} canUseBackground={Boolean(token)} onOpenSettings={() => navTo('settings')} avatarMode={avatarMode} accentColor={agentAccent} focusMode={focusMode}
            />
          )}
          {activeTab === 'browser' && (
            <BrowserView
              token={token} sessionId={sessionId} snapshot={snapshot} url={url} setUrl={setUrl}
              busy={browserBusy} status={browserStatus}
              viewing={viewing} setViewing={setViewing} onCreate={createBrowserSession}
              onNavigate={navigateBrowser} onSnapshot={() => captureSnapshot()}
              onAction={runBrowserAction} markValues={markValues} setMarkValues={setMarkValues}
              showAccessibility={showAccessibility} setShowAccessibility={setShowAccessibility}
              onOpenSettings={() => navTo('settings')}
            />
          )}
          {activeTab === 'approvals' && (
            <ApprovalsView approvals={approvals} busyId={approvalBusy} onDecision={decideApproval} onRefresh={loadApprovals} token={token} onOpenSettings={() => navTo('settings')} onViewApproval={viewApprovalScreen} />
          )}
          {activeTab === 'spaces' && (
            <SpacesView spaces={spaces} selectedSpaceId={selectedSpaceId} setSelectedSpaceId={setSelectedSpaceId}
              prompt={spacePrompt} setPrompt={setSpacePrompt} busy={spaceBusy} token={token} onCreate={createSpace}
              onCreateSample={createExpenseSpace} onDelete={deleteSpace} onOpenSettings={() => navTo('settings')} />
          )}
          {activeTab === 'routine' && <RoutineView isNative={isNativeApp()} memories={memories} setMemories={setMemories} reminders={reminders} setReminders={setReminders} accentId={accentId} />}
          {activeTab === 'settings' && (
            <SettingsView
              isNative={isNativeApp()} apiBase={apiBaseInput} setApiBase={setApiBaseInput} onSaveApiBase={saveApiBase}
              token={tokenDraft} setToken={setTokenDraft} showToken={showToken} setShowToken={setShowToken}
              tokenInputRef={tokenInputRef} onSave={saveToken} onForget={forgetToken}
              health={health} providerStatus={providerStatus} browserStatus={browserStatus} onRefresh={refreshBrowserStatus}
              approvals={approvals.length} accentId={accentId} setAccentId={setAccentId}
              avatarMode={avatarMode} setAvatarMode={setAvatarMode} focusMode={focusMode} setFocusMode={setFocusMode}
            />
          )}
        </div>
      </main>

      <nav className="mobile-nav" aria-label="Navegação móvel">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return <button type="button" key={item.id} className={activeTab === item.id ? 'mobile-nav-active' : ''} onClick={() => navTo(item.id)} aria-current={activeTab === item.id ? 'page' : undefined}>
            <span className="mobile-nav-icon"><Icon size={20} strokeWidth={1.8} />{item.id === 'spaces' && spaces.length > 0 && <i>{spaces.length}</i>}</span><small>{item.label}</small>
          </button>;
        })}
      </nav>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

function NeuralOrb({ size, color, reduceMotion = false }) {
  const canvasRef = useRef(null);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false });
    if (!gl) { setAvailable(false); return undefined; }
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) { gl.deleteShader(shader); return null; }
      return shader;
    };
    const vertex = compile(gl.VERTEX_SHADER, `#version 300 es
      precision highp float;
      uniform float uTime;
      uniform float uScale;
      out float vAlpha;
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float i = float(gl_VertexID);
        float radius = sqrt(hash(i + 17.3)) * 0.88;
        float theta = i * 2.399963 + uTime * (0.035 + hash(i + 2.1) * 0.12);
        vec2 point = vec2(cos(theta), sin(theta)) * radius;
        point += vec2(sin(i * 0.017 + uTime * 0.31), cos(i * 0.013 - uTime * 0.27)) * 0.018;
        gl_Position = vec4(point, 0.0, 1.0);
        gl_PointSize = (1.0 + hash(i + 8.7) * 3.3) * uScale;
        vAlpha = (0.18 + hash(i + 9.2) * 0.78) * (1.0 - radius * 0.32);
      }`);
    const fragment = compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform vec3 uColor;
      in float vAlpha;
      out vec4 fragColor;
      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        float glow = exp(-d * d * 27.0) * (1.0 - smoothstep(0.02, 0.5, d));
        fragColor = vec4(uColor, glow * vAlpha);
      }`);
    if (!vertex || !fragment) { setAvailable(false); return undefined; }
    const program = gl.createProgram();
    gl.attachShader(program, vertex); gl.attachShader(program, fragment); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { setAvailable(false); return undefined; }
    const colorParts = color.match(/[0-9a-f]{2}/gi)?.map((part) => parseInt(part, 16) / 255) || [0.65, 0.55, 0.98];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    gl.uniform3fv(gl.getUniformLocation(program, 'uColor'), colorParts);
    gl.uniform1f(gl.getUniformLocation(program, 'uScale'), dpr);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    const reduce = reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let paused = false;
    const draw = (time) => {
      if (paused) { frame = window.requestAnimationFrame(draw); return; }
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(gl.getUniformLocation(program, 'uTime'), reduce ? 0 : time * 0.001);
      gl.drawArrays(gl.POINTS, 0, 320);
      if (!reduce) frame = window.requestAnimationFrame(draw);
    };
    frame = window.requestAnimationFrame(draw);
    const onVisibilityChange = () => { paused = document.visibilityState !== 'visible'; };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.cancelAnimationFrame(frame);
      gl.deleteProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
    };
  }, [size, color, reduceMotion]);
  return <span className={`neural-orb ${available ? '' : 'orb-fallback'}`} style={{ width: size, height: size, '--orb-color': color }} aria-label="Núcleo neural da Giselle" role="img">{available ? <canvas ref={canvasRef} aria-hidden="true" /> : <i aria-hidden="true" />}</span>;
}

function AgentAvatar({ mode, color, size = 32, reduceMotion = false }) {
  if (mode === 'humanoid') return <span className="humanoid-avatar" style={{ width: size, height: size, '--orb-color': color }} aria-label="Giselle, modo humanoide" role="img"><i className="humanoid-head"><b /><b /><em /></i><i className="humanoid-neck" /><i className="humanoid-shoulders" /></span>;
  return <NeuralOrb size={size} color={color} reduceMotion={reduceMotion} />;
}

function HomeView({ messages, input, setInput, onSubmit, isNewConversation, setIsNewConversation, busy, chatScrollRef, onNavigate, approvals, token, onApprovalDecision, approvalBusy, onViewApproval, health, providerStatus, browserStatus, onRefresh, onVoice, voiceListening, backgroundMode, setBackgroundMode, onSpeak, canUseBackground, onOpenSettings, avatarMode, accentColor, focusMode }) {
  const suggestions = [
    { icon: Search, label: 'Comparar opções', prompt: 'Ajude-me a comparar opções para ' },
    { icon: Plane, label: 'Planear uma viagem', prompt: 'Ajude-me a pesquisar voos de Maputo para ' },
    { icon: Globe2, label: 'Pesquisar na web', prompt: 'Pesquise e resuma informações sobre ' },
  ];

  const welcomeChips = [
    { label: 'Pesquisar voos', prompt: 'Ajude-me a pesquisar voos de Maputo para ', icon: Plane },
    { label: 'Comparar opções', prompt: 'Ajude-me a comparar opções para ', icon: Search },
    { label: 'Resumir web', prompt: 'Pesquise e resuma informações sobre ', icon: Globe2 },
  ];

  const isEmpty = messages.length === 0;

  return (
    <div className="view home-view">
      {focusMode && <div className="focus-mode-banner"><Focus size={14} /> Modo Foco ativo · sugestões e efeitos decorativos reduzidos</div>}

      {isNewConversation && isEmpty && (
        <section className="home-hero welcome-state" aria-labelledby="welcome-title">
          <div className="welcome-copy">
            <div className="welcome-avatar"><AgentAvatar mode={avatarMode} color={accentColor} size={44} reduceMotion={focusMode} /></div>
            <h1 id="welcome-title">Olá, sou a Giselle.</h1>
            <p className="welcome-subtitle">Posso ajudar a pesquisar, comparar e organizar tarefas. Você mantém o controle de cada decisão importante.</p>
            <div className="welcome-chips">
              {welcomeChips.map(({ label, prompt, icon: Icon }) => (
                <button key={label} type="button" className="welcome-chip" onClick={() => { setInput(prompt); setIsNewConversation(false); }}><Icon size={13} />{label}</button>
              ))}
            </div>
          </div>
        </section>
      )}

      {! (isNewConversation && isEmpty) && (
        <>
          <section className="home-hero" aria-labelledby="home-title">
            <div className="home-hero-copy">
              <div className="home-hero-overline"><span className={`status-dot ${health === 'online' ? 'is-live' : ''}`} />{health === 'online' ? 'SERVIDOR ATIVO' : 'ASSISTENTE PESSOAL'}</div>
              <div className="eyebrow"><span className="eyebrow-line" /> GISSELLE / ESPAÇO DE TRABALHO</div>
              <h1 id="home-title">Clareza para o <span>próximo passo.</span></h1>
              <p className="page-subtitle">Pesquise, organize ideias e prepare tarefas. Você revê e confirma qualquer ação fora da Giselle.</p>
              <div className="home-hero-actions">
                <button className="hero-primary-action" type="button" onClick={() => document.getElementById('chat-composer-input')?.focus()}><Sparkles size={16} /> Começar uma conversa <ArrowRight size={15} /></button>
                <button className="hero-secondary-action" type="button" onClick={() => onNavigate('routine')}><Clock3 size={16} /> Ver rotina</button>
                <button className="hero-refresh-action" type="button" onClick={onRefresh} aria-label="Atualizar estado" title="Atualizar estado"><RefreshCw size={16} /></button>
              </div>
            </div>
            <div className="home-hero-art" aria-hidden="true">
              <span className="hero-orbit hero-orbit-one" aria-hidden="true" />
              <span className="hero-orbit hero-orbit-two" aria-hidden="true" />
              <span className="hero-art-glow" aria-hidden="true" />
              <div className="hero-avatar-stage"><AgentAvatar mode={avatarMode} color={accentColor} size={124} reduceMotion={focusMode} /></div>
              <span className="hero-art-label"><span className="hero-art-led" />GISSELLE <i>ASSISTENTE</i></span>
              <span className="hero-art-caption">PESQUISAR · ORGANIZAR · PREPARAR</span>
            </div>
          </section>

          <div className="home-grid">
            <section className="chat-card glass-card">
              <div className="card-head chat-card-head"><div className="agent-avatar"><AgentAvatar mode={avatarMode} color={accentColor} size={34} reduceMotion={focusMode} /></div><div><strong>Converse com a Giselle</strong><span><span className={`status-dot ${providerStatus === 'online' ? 'is-live' : ''}`} /> {health !== 'online' ? 'API indisponível' : providerStatus === 'unknown' ? 'IA ainda não testada' : providerStatusLabel(providerStatus)}</span></div><div className="model-selector">
  <span className="model-label">{selectedModel === 'openai' ? '⚡' : selectedModel === 'llama' ? '🧠' : '✨'}</span>
  <select
    value={selectedModel}
    onChange={(e) => setSelectedModel(e.target.value)}
    className="model-select"
    aria-label="Modelo de IA"
  >
    {AI_MODELS.map((m) => (
      <option key={m.id} value={m.id}>{m.label}</option>
    ))}
  </select>
</div></div>
              <div className="chat-scroll" ref={chatScrollRef} aria-live="polite">
                {messages.map((message) => <ChatMessage key={message.id} message={message} onSpeak={onSpeak} avatarMode={avatarMode} accentColor={accentColor} reduceMotion={focusMode} />)}
                {busy && <div className="chat-message assistant-message"><div className="message-avatar"><BrandMark small /></div><div className="message-body"><span className="message-name">GISSELLE <i>ASSISTENTE</i></span><div className="thinking-indicator"><span /><span /><span /> <em>Organizando uma resposta…</em></div></div></div>}
              </div>
              {messages.length < 3 && !isNewConversation && <div className="suggestion-row">{suggestions.map(({ icon: Icon, label, prompt }) => <button key={label} onClick={() => setInput(prompt)} type="button"><Icon size={14} />{label}<ArrowUpRight size={13} /></button>)}</div>}
              <form className="chat-composer" onSubmit={onSubmit}>
                <textarea id="chat-composer-input" value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSubmit(event); } }} placeholder="Escreva uma pergunta ou peça ajuda…" rows={1} aria-label="Mensagem para Giselle" />
                <div className="composer-bottom"><div className="composer-actions"><button type="button" className={`voice-button ${voiceListening ? 'voice-button-active' : ''}`} onClick={onVoice} aria-label={voiceListening ? 'Parar ditado' : 'Iniciar ditado por voz'} title={voiceListening ? 'Parar ditado' : 'Falar em português'}>{voiceListening ? <MicOff size={16} /> : <Mic size={16} />}</button><button type="button" className={`background-task-button ${backgroundMode ? 'selected' : ''}`} onClick={() => { if (!canUseBackground) { onOpenSettings(); return; } setBackgroundMode(!backgroundMode); }} title={canUseBackground ? 'Processar esta próxima mensagem na fila remota' : 'Configure o token para usar tarefas em segundo plano'} aria-pressed={backgroundMode}><Clock3 size={14} /><span>Fila</span></button><button type="submit" className="send-button" disabled={!input.trim() || busy} aria-label="Enviar mensagem"><Send size={17} /></button></div></div>
              </form>
              <div className="chat-disclaimer"><ShieldCheck size={13} /> Ações sensíveis exigem aprovação. Voz usa o serviço Android ou navegador; tarefas na fila dependem do servidor e da conexão.</div>
            </section>

            <aside className="home-side-column">
              <button className="approval-teaser glass-card" type="button" onClick={() => onNavigate('approvals')}>
                <span className="approval-teaser-icon"><ShieldCheck size={18} /></span><span className="approval-teaser-copy"><strong>Centro de aprovações</strong><small>{approvals.length ? `${approvals.length} ação${approvals.length > 1 ? 'ões' : ''} aguardando` : 'Você mantém a palavra final'}</small></span><span className="approval-count">{String(approvals.length).padStart(2, '0')}</span><ArrowRight className="approval-arrow" size={15} />
              </button>
              <div className="system-note"><div className="system-note-icon"><Zap size={15} /></div><p><strong>Privacidade primeiro.</strong> {health !== 'online' ? 'Verifique a conexão com o servidor.' : providerStatus === 'unknown' ? 'A API está acessível; envie uma mensagem para testar a IA.' : providerStatusHint(providerStatus)} Evite partilhar senhas e códigos.</p><span className={`system-note-state ${providerStatus !== 'online' ? 'state-warn' : ''}`}>{health !== 'online' ? 'API OFFLINE' : providerStatusLabel(providerStatus)}</span></div>
            </aside>
          </div>
        </>
      )}

      {approvals.length > 0 && <section className="dashboard-critical-approval"><div className="dashboard-approval-heading"><span className="section-kicker"><ShieldAlert size={13} /> APROVAÇÃO PENDENTE · {approvals.length}</span><button className="subtle-icon-action" type="button" onClick={() => onNavigate('approvals')}>Ver fila <ArrowRight size={14} /></button></div><ApprovalCard approval={approvals[0]} busy={approvalBusy === approvals[0].id} onDecision={onApprovalDecision} token={token} onView={onViewApproval} /></section>}
      <div className="home-footer-note"><span>GISSELLE / ASSISTENTE PESSOAL</span><span>SUAS DECISÕES <span className="footer-dot" /> SEM ENVIO AUTOMÁTICO</span></div>
    </div>
  );
}

function ChatMessage({ message, onSpeak, avatarMode, accentColor, reduceMotion = false }) {
  const isAssistant = message.role === 'assistant';
  return (
    <div className={`chat-message ${isAssistant ? 'assistant-message' : 'user-message'}`}>
      {isAssistant ? <div className="message-avatar"><AgentAvatar mode={avatarMode} color={accentColor} size={27} reduceMotion={reduceMotion} /></div> : <div className="user-avatar">EU</div>}
      <div className="message-body">
        <span className="message-name">{isAssistant ? <>GISSELLE <i>ASSISTENTE</i></> : 'VOCÊ'}</span>
        <div className={`message-bubble ${message.failed ? 'message-failed' : ''}`}>{message.content}</div>{isAssistant && message.content && !message.pending && <button className="message-speak" type="button" onClick={() => onSpeak(message.content)} aria-label="Ouvir resposta" title="Ouvir resposta"><Mic size={13} /> Ouvir</button>}
        {message.activity?.length > 0 && <details className="thought-stream" open={message.pending}>
          <summary><Activity size={13} /><span>FLUXO DA SOLICITAÇÃO</span><small>{message.pending ? 'EM CURSO' : `${message.activity.length} EVENTOS`}</small><ChevronDown size={13} /></summary>
          <ol>{message.activity.map((event, index) => <li className={`stream-${event.status}`} key={`${event.label}-${index}`}><span className="stream-marker">{event.status === 'active' ? <LoaderCircle className="spin" size={12} /> : event.status === 'failed' ? <X size={12} /> : <Check size={12} />}</span><span>{event.label}</span></li>)}</ol>
          <p>Mostramos eventos operacionais verificáveis, não o raciocínio interno privado do modelo.</p>
        </details>}
      </div>
    </div>
  );
}

function RoutineView({ isNative, memories, setMemories, reminders, setReminders }) {
  const [section, setSection] = useState('memory');
  const [notice, setNotice] = useState('');
  const tabs = [
    { id: 'memory', label: 'Memória local', icon: Brain },
    { id: 'reminders', label: 'Lembretes', icon: AlarmClock },
    { id: 'actions', label: 'Ações rápidas', icon: Zap },
  ];
  return <div className="view routine-view"><div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> ROTINA / NO DISPOSITIVO</div><h1>Pequenas coisas, <span>no seu ritmo.</span></h1><p className="page-subtitle">Lembranças locais, notificações e atalhos nativos. Ações de envio ainda passam pelo seu consentimento.</p></div></div><div className="routine-tabs" role="tablist" aria-label="Ferramentas da rotina">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={section === id} className={section === id ? 'selected' : ''} onClick={() => { setSection(id); setNotice(''); }}><Icon size={15} />{label}</button>)}</div>{notice && <div className="routine-notice" role="status">{notice}</div>}{section === 'memory' && <MemoryPanel memories={memories} setMemories={setMemories} setNotice={setNotice} />}{section === 'reminders' && <ReminderPanel isNative={isNative} reminders={reminders} setReminders={setReminders} setNotice={setNotice} />}{section === 'actions' && <QuickActionPanel isNative={isNative} setNotice={setNotice} />}</div>;
}

function MemoryPanel({ memories, setMemories, setNotice }) {
  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const save = (event) => {
    event.preventDefault();
    const note = draft.trim();
    if (note.length < 3 || note.length > 240) { setNotice('A lembrança deve ter entre 3 e 240 caracteres.'); return; }
    if (containsSensitiveMemory(note)) { setNotice('Não guardei: o texto parece conter uma senha, chave, código ou número de cartão.'); return; }
    if (memories.some((item) => item.note.toLocaleLowerCase() === note.toLocaleLowerCase())) { setNotice('Essa lembrança já existe.'); return; }
    if (memories.length >= 50) { setNotice('Limite de 50 lembranças locais atingido.'); return; }
    setMemories((current) => [{ id: crypto.randomUUID(), note, createdAt: Date.now() }, ...current]);
    setDraft(''); setNotice('Lembrança guardada só neste dispositivo.');
  };
  return <section className="glass-card routine-card"><div className="routine-card-heading"><div className="routine-card-icon"><Brain size={19} /></div><div><span className="section-kicker">MÁXIMO 50 NOTAS · NÃO VÃO AO MODELO</span><h2>Memória pessoal</h2></div><span className="routine-count">{memories.length}/50</span></div><p className="settings-copy">Diga no chat “Lembra que estaciono no piso 3” e depois pergunte “Onde estacionei?”. A consulta responde localmente. Os dados ficam no armazenamento da WebView (não criptografado); não guarde segredos e apague-os quando quiser.</p><form className="memory-form" onSubmit={save}><label className="field-label" htmlFor="memory-note">LEMBRANÇA</label><textarea id="memory-note" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={240} rows={2} placeholder="Ex.: Prefiro notificações no período da manhã" /><button className="button button-primary" type="submit" disabled={!draft.trim() || memories.length >= 50}><Bookmark size={15} /> Guardar localmente</button></form><div className="memory-list">{memories.length === 0 ? <div className="routine-empty"><Brain size={22} /><strong>Nenhuma lembrança salva</strong><span>Use o chat ou o formulário para adicionar uma nota não sensível.</span></div> : memories.map((item) => <article className="memory-item" key={item.id}><div><strong>{item.note}</strong><time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString('pt-MZ')}</time></div><button type="button" className="icon-button" onClick={() => { setMemories((current) => current.filter((memory) => memory.id !== item.id)); setNotice('Lembrança removida.'); }} aria-label={`Apagar lembrança: ${item.note}`}><Trash2 size={16} /></button></article>)}</div>{memories.length > 0 && <div className="memory-clear-row">{confirmClear ? <><span>Apagar todas as lembranças?</span><button type="button" className="button button-danger-quiet button-sm" onClick={() => { setMemories([]); setConfirmClear(false); setNotice('Todas as lembranças locais foram apagadas.'); }}>Sim, apagar</button><button type="button" className="button button-secondary button-sm" onClick={() => setConfirmClear(false)}>Cancelar</button></> : <button className="button button-danger-quiet button-sm" type="button" onClick={() => setConfirmClear(true)}><Trash2 size={14} /> Apagar todas</button>}</div>}</section>;
}

function ReminderPanel({ isNative, reminders, setReminders, setNotice }) {
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const scheduleReminder = async (event) => {
    event.preventDefault();
    const text = title.trim();
    const at = new Date(when).getTime();
    if (!text || text.length > 160 || !Number.isFinite(at) || at <= Date.now()) { setNotice('Escreva o lembrete e escolha uma data futura.'); return; }
    if (containsSensitiveMemory(text)) { setNotice('Evitei pôr uma provável senha, código ou cartão numa notificação da tela bloqueada.'); return; }
    if (reminders.length >= 100) { setNotice('Limite de 100 lembretes pendentes atingido.'); return; }
    if (!isNative) { setNotice('Notificações agendadas exigem a aplicação Android instalada.'); return; }
    setBusy(true);
    try {
      let permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') permission = await LocalNotifications.requestPermissions();
      if (permission.display !== 'granted') throw new Error('Permissão de notificações não concedida nas definições Android.');
      let id = (Date.now() % 2_000_000_000) + 1;
      while (reminders.some((item) => item.id === id)) id = id === 2_000_000_000 ? 1 : id + 1;
      await LocalNotifications.schedule({ notifications: [{ id, title: 'Lembrete da Giselle', body: text, schedule: { at: new Date(at), allowWhileIdle: true } }] });
      setReminders((current) => [{ id, title: text, at }, ...current].slice(0, 100));
      setTitle(''); setWhen(''); setNotice('Lembrete agendado no Android. O sistema pode atrasar notificações para poupar bateria.');
    } catch (error) { setNotice(error.message || 'Não foi possível agendar a notificação.'); }
    finally { setBusy(false); }
  };
  const cancelReminder = async (reminder) => {
    try { if (isNative) await LocalNotifications.cancel({ notifications: [{ id: reminder.id }] }); }
    catch { setNotice('O Android não confirmou o cancelamento. Confira a fila de notificações.'); return; }
    setReminders((current) => current.filter((item) => item.id !== reminder.id));
    setNotice('Lembrete removido.');
  };
  return <section className="glass-card routine-card"><div className="routine-card-heading"><div className="routine-card-icon"><AlarmClock size={19} /></div><div><span className="section-kicker">NOTIFICAÇÃO LOCAL · SEM SERVIDOR</span><h2>Lembretes</h2></div><span className="routine-count">{reminders.length}</span></div><p className="settings-copy">O Android agenda a notificação neste aparelho; a Giselle não precisa continuar aberta. Horários podem variar por otimização de bateria e permissões do aparelho. O conteúdo pode aparecer na tela bloqueada.</p>{!isNative && <div className="inline-warning"><Smartphone size={17} /><div><strong>Disponível no app Android</strong><span>O navegador não garante execução de notificações com a página fechada.</span></div></div>}<form className="reminder-form" onSubmit={scheduleReminder}><label className="field-label" htmlFor="reminder-text">LEMBRAR DE</label><input id="reminder-text" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} placeholder="Ex.: tomar água" /><label className="field-label" htmlFor="reminder-when">DATA E HORA</label><input id="reminder-when" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} /><button className="button button-primary" type="submit" disabled={busy || !title.trim() || !when}>{busy ? <LoaderCircle className="spin" size={15} /> : <AlarmClock size={15} />} Agendar lembrete</button></form><div className="reminder-list">{reminders.length === 0 ? <div className="routine-empty"><Timer size={22} /><strong>Sem lembretes pendentes</strong><span>Crie um acima; o Android pedirá permissão se necessário.</span></div> : reminders.slice().sort((a, b) => a.at - b.at).map((item) => <article className="memory-item" key={item.id}><div><strong>{item.title}</strong><time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleString('pt-MZ')}</time></div><button type="button" className="icon-button" onClick={() => cancelReminder(item)} aria-label={`Cancelar lembrete: ${item.title}`}><X size={16} /></button></article>)}</div></section>;
}

function QuickActionPanel({ isNative, setNotice }) {
  const [query, setQuery] = useState('');
  const actions = [
    { label: 'Novo alarme', icon: AlarmClock, kind: 'intent', value: 'android.intent.action.SET_ALARM' },
    { label: 'Novo temporizador', icon: Timer, kind: 'intent', value: 'android.intent.action.SET_TIMER' },
    { label: 'Som e volume', icon: Volume2, kind: 'intent', value: 'android.settings.SOUND_SETTINGS' },
    { label: 'Ecrã e brilho', icon: Sun, kind: 'intent', value: 'android.settings.DISPLAY_SETTINGS' },
    { label: 'Abrir WhatsApp', icon: Smartphone, kind: 'package', value: 'com.whatsapp' },
    { label: 'Abrir Agenda', icon: CalendarDays, kind: 'package', value: 'com.google.android.calendar' },
    { label: 'Abrir Gmail', icon: ExternalLink, kind: 'package', value: 'com.google.android.gm' },
  ];
  const launch = async (action) => {
    try {
      if (!isNative) throw new Error('Este atalho abre componentes Android e só funciona no app instalado.');
      const result = await AppLauncher.openUrl({ url: action.value });
      if (!result.completed) throw new Error('O dispositivo não encontrou uma aplicação compatível.');
      setNotice(`${action.label}: aberto no Android. Confira e conclua a configuração no app de destino.`);
    } catch (error) { setNotice(error.message || 'Não foi possível abrir o app.'); }
  };
  const search = async (provider) => {
    const term = query.trim();
    if (!term) { setNotice('Escreva uma cidade ou pesquisa primeiro.'); return; }
    const q = encodeURIComponent(term);
    const urls = {
      web: `https://duckduckgo.com/?q=${q}`,
      wiki: `https://en.wikipedia.org/w/index.php?search=${q}`,
      weather: `https://duckduckgo.com/?q=${encodeURIComponent(`weather ${term}`)}`,
      news: `https://news.google.com/search?q=${q}`,
    };
    try {
      if (isNative) {
        const result = await AppLauncher.openUrl({ url: urls[provider] });
        if (!result.completed) throw new Error('Não foi possível abrir o navegador.');
      } else {
        const result = window.open(urls[provider], '_blank', 'noopener,noreferrer');
        if (!result) throw new Error('O navegador bloqueou a abertura da pesquisa.');
      }
      setNotice('Pesquisa aberta no navegador externo. O texto da consulta será enviado ao site escolhido.');
    } catch (error) { setNotice(error.message || 'Falha ao abrir a pesquisa.'); }
  };
  return <div className="routine-grid"><section className="glass-card routine-card"><div className="routine-card-heading"><div className="routine-card-icon"><Zap size={19} /></div><div><span className="section-kicker">SEM CHAMADA DE IA</span><h2>Atalhos nativos Android</h2></div></div><p className="settings-copy">Abre telas ou apps do telefone. Alarmes e timers ficam em rascunho no Relógio para você confirmar; a Giselle não muda o volume nem altera definições silenciosamente.</p><div className="quick-action-grid">{actions.map(({ label, icon: Icon, ...action }) => <button key={label} type="button" className="quick-action" onClick={() => launch(action)} disabled={!isNative}><Icon size={17} /><span>{label}</span><ArrowUpRight size={13} /></button>)}</div>{!isNative && <p className="routine-muted">Instale a versão Android para usar intents locais.</p>}</section><section className="glass-card routine-card"><div className="routine-card-heading"><div className="routine-card-icon"><Search size={19} /></div><div><span className="section-kicker">PESQUISA EXTERNA</span><h2>Clima, notícias e web</h2></div></div><p className="settings-copy">Abre DuckDuckGo, Google News ou Wikipedia. A busca ocorre fora da Giselle; para resumir resultados dentro do chat é necessária uma integração de pesquisa com o servidor.</p><label className="field-label" htmlFor="routine-search">CIDADE OU TEMA</label><input id="routine-search" className="routine-search-input" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={160} placeholder="Maputo, tecnologia, história…" /><div className="quick-action-grid"><button type="button" className="quick-action" onClick={() => search('weather')}><CloudSun size={17} /><span>Clima</span><ArrowUpRight size={13} /></button><button type="button" className="quick-action" onClick={() => search('news')}><Newspaper size={17} /><span>Notícias</span><ArrowUpRight size={13} /></button><button type="button" className="quick-action" onClick={() => search('web')}><Search size={17} /><span>DuckDuckGo</span><ArrowUpRight size={13} /></button><button type="button" className="quick-action" onClick={() => search('wiki')}><BookOpen size={17} /><span>Wikipedia</span><ArrowUpRight size={13} /></button></div></section></div>;
}

function BrowserView({ token, sessionId, snapshot, url, setUrl, busy, status, viewing, setViewing, onCreate, onNavigate, onSnapshot, onAction, markValues, setMarkValues, showAccessibility, setShowAccessibility, onOpenSettings }) {
  const marks = snapshot?.set_of_marks || [];
  const [copied, setCopied] = useState(false);
  const remoteFrameRef = useRef(null);
  const copyUrl = async () => {
    try { await navigator.clipboard.writeText(snapshot?.url || url); setCopied(true); window.setTimeout(() => setCopied(false), 1200); } catch { /* clipboard permission is optional */ }
  };
  return (
    <div className="view browser-view">
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> NAVEGAÇÃO / SESSÃO REMOTA</div><h1>O mundo lá fora, <span>sob controle.</span></h1><p className="page-subtitle">Pesquise lojas e viagens numa sessão isolada. Cada passo importante continua sendo seu.</p></div><div className="browser-status-pill"><span className={`status-dot ${status?.started ? 'is-live' : ''}`} />{status?.started ? 'NAVEGADOR ATIVO' : 'AGUARDANDO SESSÃO'}</div></div>
      {!token && <div className="inline-warning"><LockKeyhole size={18} /><div><strong>Conecte o controle seguro</strong><span>Adicione seu BROWSER_API_TOKEN para iniciar uma sessão.</span></div><button className="button button-secondary button-sm" onClick={onOpenSettings}>Configurar <ArrowRight size={14} /></button></div>}
      <div className="browser-workspace glass-card">
        <div className="browser-toolbar"><div className="browser-lights"><i /><i /><i /></div><form className="address-bar" onSubmit={sessionId ? onNavigate : onCreate}><LockKeyhole size={13} /><input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://site.com" aria-label="Endereço web" /><button type="submit" disabled={busy || !token} aria-label={sessionId ? 'Navegar' : 'Criar sessão'}>{busy ? <LoaderCircle className="spin" size={16} /> : sessionId ? <ArrowRight size={16} /> : <Plus size={16} />}</button></form><button className="browser-tool-icon" onClick={onSnapshot} disabled={!sessionId || busy} title="Atualizar snapshot"><RefreshCw size={15} /></button><button className="browser-tool-icon" onClick={copyUrl} disabled={!snapshot} title="Copiar endereço">{copied ? <Check size={15} /> : <SquareArrowOutUpRight size={15} />}</button></div>
        <div className="browser-subbar"><span className="browser-current-url"><Globe2 size={13} />{snapshot?.url || (sessionId ? 'A obter endereço…' : 'Nenhuma sessão aberta')}</span><div className="browser-view-switch"><button onClick={() => setViewing('live')} className={viewing === 'live' ? 'selected' : ''}><Laptop size={13} /> Ao vivo</button><button onClick={() => setViewing('screenshot')} className={viewing === 'screenshot' ? 'selected' : ''}><Eye size={13} /> Captura</button><button onClick={() => setViewing('elements')} className={viewing === 'elements' ? 'selected' : ''}><MousePointer2 size={13} /> Elementos <span>{marks.length}</span></button></div>{sessionId && <button className="browser-takeover" type="button" onClick={() => remoteFrameRef.current?.focus()}><MousePointer2 size={14} /> Assumir controle</button>}</div>
        {viewing === 'elements' ? (
          <div className="elements-pane">
            {!sessionId ? <EmptyState icon={MousePointer2} title="Sem página para inspecionar" description="Abra uma sessão para capturar a árvore de acessibilidade e os controles interativos." action="Abrir navegador" onAction={onCreate} /> : !marks.length ? <EmptyState icon={Search} title="Nenhum controle capturado" description="Atualize a página para gerar um novo Set-of-Marks." action="Capturar elementos" onAction={onSnapshot} /> : <div className="mark-list">{marks.map((mark) => <MarkCard key={mark.id} mark={mark} value={markValues[mark.id] || ''} setValue={(value) => setMarkValues((current) => ({ ...current, [mark.id]: value }))} onClick={() => onAction({ action: 'click', mark_id: mark.id })} onFill={() => onAction({ action: 'fill', mark_id: mark.id, value: markValues[mark.id] || '' })} busy={busy} />)}</div>}
          </div>
        ) : (
          <div className={`browser-viewport ${viewing === 'live' ? 'remote-open' : ''}`}>
            {!sessionId ? <div className="browser-placeholder"><div className="placeholder-globe"><Globe2 size={30} /></div><strong>Seu navegador, pronto para explorar.</strong><span>Digite um endereço e crie uma sessão isolada do Chromium.</span><button className="button button-primary" onClick={onCreate} disabled={!token || busy}>{busy ? <LoaderCircle className="spin" size={16} /> : <Globe2 size={16} />} Iniciar navegação</button></div> : viewing === 'live' ? <iframe ref={remoteFrameRef} title="Navegador Linux Chromium ao vivo — controle por toque e teclado" src={backendUrl('/vnc/')} allow="clipboard-read; clipboard-write; fullscreen" /> : snapshot?.screenshot_base64 ? <img className="browser-screenshot" src={`data:image/jpeg;base64,${snapshot.screenshot_base64}`} alt="Captura atual da página no navegador" /> : <div className="remote-paused"><Eye size={24} /><span>Capture a página para visualizar a imagem.</span><button className="button button-secondary button-sm" onClick={onSnapshot}>Capturar agora</button></div>}
            {sessionId && <div className="viewport-badge"><span className="status-dot is-live" /> SESSÃO {sessionId.slice(0, 6).toUpperCase()}</div>}
            {busy && <div className="viewport-loading"><LoaderCircle className="spin" size={20} /><span>Atualizando navegador…</span></div>}
          </div>
        )}
        <div className="browser-workspace-footer"><div><span className="secure-lock"><ShieldCheck size={13} /></span><span>Contexto isolado · tráfego HTTPS</span></div><button onClick={() => setShowAccessibility((value) => !value)} type="button">{showAccessibility ? 'Ocultar AXTree' : 'Ver AXTree'}<ChevronDown size={14} className={showAccessibility ? 'rotate-180' : ''} /></button></div>
        {showAccessibility && <div className="ax-tree-panel"><div className="ax-tree-header"><span>CHROMIUM ACCESSIBILITY TREE</span><span>{snapshot?.accessibility_tree?.total_nodes || 0} NODES</span></div>{snapshot?.accessibility_tree ? <pre>{JSON.stringify(snapshot.accessibility_tree, null, 2)}</pre> : <p>Capture uma página para ver a árvore semântica.</p>}</div>}
      </div>
      <div className="browser-bottom-grid">
        <div className="browser-guide glass-card"><div className="guide-icon"><Compass size={19} /></div><div><span className="section-kicker">FLUXO RECOMENDADO</span><strong>Observe. Pesquise. Decida.</strong><p>Abra uma loja ou companhia aérea, inspecione os elementos e compare opções. Pagamentos e reservas pedem aprovação.</p></div><span className="guide-step">01 — 03</span></div>
        <div className="browser-stats glass-card"><span className="section-kicker">SESSÃO ATUAL</span><div className="stats-row"><div><strong>{marks.length.toString().padStart(2, '0')}</strong><span>elementos</span></div><i /><div><strong>{snapshot?.accessibility_tree?.total_nodes || '—'}</strong><span>nós AX</span></div><i /><div><strong>{status?.active_sessions ?? '—'}</strong><span>sessões</span></div></div></div>
      </div>
    </div>
  );
}

function MarkCard({ mark, value, setValue, onClick, onFill, busy }) {
  const canFill = ['textbox', 'searchbox', 'combobox', 'textarea', 'input', 'select'].includes((mark.role || '').toLowerCase()) || ['input', 'textarea'].includes(mark.tag);
  return (
    <div className="mark-card"><div className="mark-number">{String(mark.id).padStart(2, '0')}</div><div className="mark-info"><span className="mark-role">{mark.role || mark.tag}</span><strong>{mark.name || `Elemento ${mark.id}`}</strong><small>{mark.tag} · x:{mark.rect?.x ?? 0} y:{mark.rect?.y ?? 0}</small></div>{canFill && <div className="mark-fill-control"><input aria-label={`Texto para ${mark.name || `elemento ${mark.id}`}`} value={value} onChange={(event) => setValue(event.target.value)} placeholder="Preencher…" /><button onClick={onFill} disabled={busy || !value} type="button" aria-label="Preencher elemento"><ArrowUpRight size={16} /></button></div>}<button className="mark-click-button" onClick={onClick} disabled={busy} type="button"><MousePointer2 size={15} /><span>{canFill ? 'Focar' : 'Ativar'}</span></button></div>
  );
}

function ApprovalsView({ approvals, busyId, onDecision, onRefresh, token, onOpenSettings, onViewApproval }) {
  return (
    <div className="view approvals-view">
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> APROVAÇÕES / REVISÃO HUMANA</div><h1>Você tem a <span>palavra final.</span></h1><p className="page-subtitle">A Giselle pode preparar o próximo passo. Só você pode autorizá-lo.</p></div><button className="subtle-icon-action" onClick={onRefresh} disabled={!token}><RefreshCw size={16} /><span>Atualizar fila</span></button></div>
      <div className="approval-banner glass-card"><div className="approval-shield"><ShieldCheck size={25} /></div><div><span className="section-kicker">CAMADA DE SEGURANÇA</span><strong>Compras, pagamentos e reservas não são automáticos.</strong><p>Confira cada ação e seu contexto antes de aprovar. A decisão é de uso único e expira após 5 minutos.</p></div><div className="approval-banner-count"><strong>{String(approvals.length).padStart(2, '0')}</strong><span>NA FILA</span></div></div>
      {!token ? <div className="glass-card approval-empty-card"><EmptyState icon={KeyRound} title="Conecte sua sessão segura" description="Adicione o token do navegador para carregar pedidos de aprovação." action="Abrir configurações" onAction={onOpenSettings} /></div> : approvals.length === 0 ? <div className="glass-card approval-empty-card"><EmptyState icon={BadgeCheck} title="Tudo em ordem, por enquanto." description="Quando uma ação importante precisar da sua autorização, ela aparecerá aqui. Nada será executado sem sua decisão." /></div> : <div className="approval-list">{approvals.map((approval) => <ApprovalCard key={approval.id} approval={approval} busy={busyId === approval.id} onDecision={onDecision} token={token} onView={onViewApproval} />)}</div>}
      <div className="approval-footnote"><LockKeyhole size={14} /><span>Aprovações ficam vinculadas a uma sessão e ao controle autenticado deste dispositivo.</span><span>·</span><span>Pedidos expirados são descartados.</span></div>
    </div>
  );
}

function ApprovalCard({ approval, busy, onDecision, token, onView }) {
  const expires = Math.max(0, Math.ceil((approval.expires_at * 1000 - Date.now()) / 1000));
  const [secondsLeft, setSecondsLeft] = useState(expires);
  const [screenshot, setScreenshot] = useState('');
  const [screenshotError, setScreenshotError] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setSecondsLeft(Math.max(0, Math.ceil((approval.expires_at * 1000 - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [approval.expires_at]);
  useEffect(() => {
    let active = true;
    if (approval.screenshot_available && token) {
      apiRequest(`/api/v1/browser/approvals/${encodeURIComponent(approval.id)}/screenshot`, {}, token)
        .then((result) => { if (active) setScreenshot(result.data.screenshot_base64 || ''); })
        .catch(() => { if (active) setScreenshotError(true); });
    }
    return () => { active = false; };
  }, [approval.id, approval.screenshot_available, token]);
  let origin = approval.page_url || '';
  try { if (origin) origin = new URL(origin).host; } catch { origin = 'Origem não reconhecida'; }
  return (
    <article className="approval-card glass-card"><div className="approval-card-top"><div className="approval-type-icon"><Plane size={18} /></div><div className="approval-title-wrap"><span className="approval-label">AÇÃO REQUER APROVAÇÃO <i /></span><h3>{approval.summary || 'Ação importante no navegador'}</h3></div><span className="approval-timer"><Clock3 size={13} /> {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</span></div>{approval.page_url && <a className="approval-origin" href={approval.page_url} target="_blank" rel="noreferrer"><Globe2 size={13} /><span>ORIGEM</span><strong>{origin}</strong><ExternalLink size={12} /></a>}{approval.screenshot_available && <div className="approval-screenshot-wrap">{screenshot ? <img className="approval-screenshot" src={`data:image/jpeg;base64,${screenshot}`} alt="Captura do navegador no momento em que a ação foi pausada" /> : <div className="approval-screenshot-placeholder"><Eye size={17} /><span>{screenshotError ? 'Captura indisponível ou expirada.' : 'Carregando captura segura…'}</span></div>}</div>}<div className="approval-context"><div><span>SESSÃO</span><strong>{approval.session_id?.slice(0, 10) || '—'}</strong></div><div><span>TIPO DE AÇÃO</span><strong>{approval.action === 'click_relative' ? 'Interação visual' : 'Ativação de controle'}</strong></div><div><span>USO</span><strong>Único · não repetível</strong></div></div><div className="approval-card-warning"><ShieldAlert size={15} /><span>Verifique o destino e os detalhes da página antes de permitir uma reserva, compra ou pagamento.</span></div><div className="approval-card-actions">{onView && <button className="button button-secondary" type="button" onClick={() => onView(approval)}><Eye size={15} /> Ver tela</button>}<button className="button button-danger-quiet" onClick={() => onDecision(approval, false)} disabled={busy || secondsLeft === 0}>{busy ? <LoaderCircle className="spin" size={15} /> : <X size={15} />} Recusar</button><button className="button button-approve" onClick={() => onDecision(approval, true)} disabled={busy || secondsLeft === 0}>{busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />} Aprovar uma vez</button></div></article>
  );
}

function SpacesView({ spaces, selectedSpaceId, setSelectedSpaceId, prompt, setPrompt, busy, token, onCreate, onCreateSample, onDelete, onOpenSettings }) {
  const selected = spaces.find((space) => space.id === selectedSpaceId);
  return (
    <div className="view spaces-view">
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> MINI-APPS / ESPAÇOS</div><h1>Ferramentas <span>do seu jeito.</span></h1><p className="page-subtitle">Crie mini-apps a partir de uma descrição. Os Espaços ficam salvos neste dispositivo.</p></div><span className="spaces-count"><AppWindow size={15} /> {spaces.length} salvo{spaces.length === 1 ? '' : 's'}</span></div>
      <section className="space-create-card glass-card">
        <div className="space-create-heading"><div className="settings-symbol settings-symbol-purple"><Sparkles size={18} /></div><div><span className="section-kicker">GERAÇÃO VALIDADA</span><h2>O que você quer montar?</h2></div></div>
        <form onSubmit={onCreate} className="space-create-form"><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} maxLength={700} placeholder="Ex.: calculadora para dividir despesas de uma viagem entre pessoas…" aria-label="Descreva o mini-app" /><div className="space-create-footer"><span>O modelo cria uma especificação de calculadora validada; nenhum código arbitrário é executado.</span><button className="button button-primary" type="submit" disabled={!prompt.trim() || busy || !token}>{busy ? <LoaderCircle className="spin" size={16} /> : <Sparkles size={16} />} Criar Espaço</button></div></form>{!token && <button className="space-auth-notice" type="button" onClick={onOpenSettings}><KeyRound size={13} /> Configure o token seguro do cockpit para gerar Espaços com a IA.<span>Configurar</span></button>}
        <button className="space-sample-button" type="button" onClick={onCreateSample}><Calculator size={14} /> Criar exemplo local: divisor de despesas</button>
      </section>
      {selected ? <SpaceRunner key={selected.id} space={selected} onBack={() => setSelectedSpaceId('')} onDelete={() => onDelete(selected.id)} /> : spaces.length ? <section className="space-library"><div className="space-library-heading"><span className="section-kicker">SUA BIBLIOTECA</span><span>{spaces.length} mini-app{spaces.length === 1 ? '' : 's'}</span></div><div className="space-grid">{spaces.map((space) => <article className="space-tile glass-card" key={space.id}><div className="space-tile-icon"><Calculator size={19} /></div><span className="space-tile-tag">MINI-APP</span><h3>{space.title}</h3><p>{space.description}</p><div className="space-tile-actions"><button className="button button-primary button-sm" type="button" onClick={() => setSelectedSpaceId(space.id)}>Abrir <ArrowRight size={14} /></button><button className="space-delete-button" type="button" onClick={() => onDelete(space.id)} aria-label={`Excluir ${space.title}`} title="Excluir mini-app"><Trash2 size={15} /></button></div></article>)}</div></section> : <div className="glass-card spaces-empty"><EmptyState icon={AppWindow} title="Seus Espaços começam aqui" description="Descreva uma ferramenta simples ou experimente o divisor de despesas. Os dados ficam no armazenamento local deste navegador." /></div>}
    </div>
  );
}

function SpaceRunner({ space, onBack, onDelete }) {
  const [values, setValues] = useState(() => {
    try { return JSON.parse(localStorage.getItem(`giselle-space-data:${space.id}`) || '{}'); } catch { return {}; }
  });
  const frameRef = useRef(null);
  const frameDocument = useMemo(() => buildSpaceFrame(space), [space]);
  useEffect(() => {
    try { localStorage.setItem(`giselle-space-data:${space.id}`, JSON.stringify(values)); } catch { /* Keep the current calculation usable if storage is full. */ }
  }, [space.id, values]);
  useEffect(() => {
    const receiveValues = (event) => {
      if (event.source !== frameRef.current?.contentWindow || event.data?.type !== 'giselle-space-update' || event.data?.spaceId !== space.id) return;
      const allowedIds = new Set(space.inputs.map((field) => field.id));
      const next = {};
      for (const [id, raw] of Object.entries(event.data.values || {})) {
        if (!allowedIds.has(id) || !(typeof raw === 'string' || typeof raw === 'number') || String(raw).length > 48) continue;
        if (raw === '' || Number.isFinite(Number(raw)) && Math.abs(Number(raw)) <= 1_000_000_000) next[id] = String(raw);
      }
      setValues((current) => ({ ...current, ...next }));
    };
    window.addEventListener('message', receiveValues);
    return () => window.removeEventListener('message', receiveValues);
  }, [space.id, space.inputs]);
  const hydrateFrame = () => frameRef.current?.contentWindow?.postMessage({ type: 'giselle-space-hydrate', spaceId: space.id, values }, '*');
  return (
    <section className="space-runner glass-card">
      <div className="space-runner-top"><button className="subtle-icon-action" type="button" onClick={onBack}><ArrowRight className="back-arrow" size={14} /> Biblioteca</button><button className="space-delete-button" type="button" onClick={onDelete} aria-label="Excluir Espaço"><Trash2 size={16} /></button></div>
      <div className="space-runner-title"><div className="space-tile-icon"><Calculator size={20} /></div><div><span className="section-kicker">ESPAÇO PESSOAL · IFRAME ISOLADO</span><h2>{space.title}</h2><p>{space.description}</p></div></div>
      <iframe ref={frameRef} className="space-app-frame" title={`Mini-app isolado: ${space.title}`} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={frameDocument} onLoad={hydrateFrame} />
      <div className="space-data-note"><ShieldCheck size={14} /> Os valores ficam no armazenamento local deste dispositivo. O iframe não tem acesso à rede nem ao domínio da aplicação.</div>
    </section>
  );
}

function HardwareBridge({ token }) {
  const [node, setNode] = useState(null);
  const [callNumber, setCallNumber] = useState('');
  const [sim, setSim] = useState('movitel');
  const [tapX, setTapX] = useState('');
  const [tapY, setTapY] = useState('');
  const [speech, setSpeech] = useState('');
  const [command, setCommand] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [busyAction, setBusyAction] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!token) { setNode(null); return undefined; }
    let active = true;
    const refresh = async () => {
      try {
        const result = await apiRequest('/api/v1/hardware/status', {}, token);
        if (active) setNode(result.data);
      } catch (error) {
        if (active) setNode({ online: false, error: error.message });
      }
      if (active && command?.command_id && ['queued', 'running'].includes(command.status)) {
        try {
          const result = await apiRequest(`/api/v1/hardware/commands/${encodeURIComponent(command.command_id)}`, {}, token);
          if (active) setCommand(result.data);
        } catch (error) {
          if (active && error.status === 404) setCommand((current) => ({ ...current, status: 'expired', result: 'Comando expirado ou removido; confira o dispositivo antes de repetir.' }));
        }
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token, command?.command_id, command?.status]);

  const reviewAction = (action, parameters, summary, warning) => {
    if (!token) { setNotice('Configure o BROWSER_API_TOKEN na seção acima para enviar comandos.'); return; }
    if (!node?.online) { setNotice('O nó não está online. Ação sensível não foi enfileirada para execução posterior.'); return; }
    setPendingAction({ action, parameters, summary, warning, client_request_id: crypto.randomUUID() });
    setNotice('');
  };

  const approveAction = async () => {
    if (!pendingAction || busyAction) return;
    const request = pendingAction;
    setBusyAction(request.action);
    setNotice('');
    try {
      const result = await apiRequest('/api/v1/hardware/commands', {
        method: 'POST',
        body: JSON.stringify({ action: request.action, client_request_id: request.client_request_id, ...request.parameters, human_approved: true }),
      }, token);
      setCommand(result.data);
      setPendingAction(null);
      setNotice('Comando enviado ao nó online. O estado mostra o retorno do dispositivo, não uma verificação do resultado físico.');
    } catch (error) {
      setNotice(`${error.message || 'Não foi possível confirmar o envio.'} Se tentar novamente, o mesmo ID evita duplicar o comando.`);
    } finally {
      setBusyAction('');
    }
  };

  const requestCall = (event) => {
    event.preventDefault();
    const number = callNumber.trim();
    if (!/^\+?[0-9 ()-]{3,24}$/.test(number)) { setNotice('Use um número com 3–20 dígitos; o prefixo + é opcional.'); return; }
    reviewAction('call', { number, sim }, `Ligar para ${number} · ${sim === 'movitel' ? 'Movitel (SIM 1)' : 'TMcel (SIM 2)'}`, 'A chamada pode gerar cobrança. A seleção de SIM não é garantida; o Android pode usar a linha padrão.')
  };

  return (
    <section className="glass-card hardware-bridge-card">
      <div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Smartphone size={18} /></div><div><span className="section-kicker">PONTE TERMUX / GSM</span><h2>Nó Huawei</h2></div><span className={`service-pill ${node?.online ? 'service-live' : ''}`}><i />{!token ? 'TOKEN NECESSÁRIO' : node?.online ? 'ONLINE' : 'OFFLINE'}</span></div>
      <p className="settings-copy">O telefone consulta a nuvem a cada 3 segundos quando configurado. Ligações e toques exigem sua confirmação nesta tela e outra ativação local no Termux. <code>HARDWARE_NODE_TOKEN</code> não fica no cockpit.</p>
      <div className="hardware-node-status"><span>Último contato</span><strong>{node?.last_seen ? new Date(node.last_seen * 1000).toLocaleTimeString('pt-MZ') : 'Ainda não conectado'}</strong><span>Fila: {node?.queued ?? '—'} · ativos: {node?.active ?? '—'}</span></div>
      <form className="hardware-command-form" onSubmit={requestCall}>
        <label className="field-label" htmlFor="gsm-number">NÚMERO PARA LIGAR</label>
        <div className="hardware-call-row"><input id="gsm-number" type="tel" inputMode="tel" autoComplete="tel" maxLength={24} placeholder="+258 84 123 4567" value={callNumber} onChange={(event) => setCallNumber(event.target.value)} /><select aria-label="Operadora SIM" value={sim} onChange={(event) => setSim(event.target.value)}><option value="movitel">Movitel · SIM 1</option><option value="tmcel">TMcel · SIM 2</option></select><button className="button button-danger-quiet" type="submit" disabled={Boolean(busyAction) || !node?.online || !callNumber.trim()}>{busyAction === 'call' ? <LoaderCircle className="spin" size={15} /> : <Phone size={15} />} Pedir chamada</button></div>
      </form>
      <div className="hardware-command-form"><label className="field-label">TOQUE NO ECRÃ <span>coordenadas Android, 0–4095</span></label><div className="hardware-tap-row"><input aria-label="Coordenada X" type="number" min="0" max="4095" step="1" inputMode="numeric" placeholder="X" value={tapX} onChange={(event) => setTapX(event.target.value)} /><input aria-label="Coordenada Y" type="number" min="0" max="4095" step="1" inputMode="numeric" placeholder="Y" value={tapY} onChange={(event) => setTapY(event.target.value)} /><button className="button button-secondary" type="button" disabled={Boolean(busyAction) || !node?.online || tapX === '' || tapY === ''} onClick={() => reviewAction('tap', { x: Number(tapX), y: Number(tapY) }, `Toque no ecrã · X ${tapX}, Y ${tapY}`, 'Pode ativar qualquer elemento nestas coordenadas. Confirme apenas após verificar o ecrã do telefone.')}>{busyAction === 'tap' ? <LoaderCircle className="spin" size={15} /> : <MousePointer2 size={15} />} Enviar toque</button></div></div>
      <div className="hardware-command-form"><label className="field-label" htmlFor="device-speech">FALAR NO TELEFONE <span>áudio local; não entra na chamada</span></label><div className="hardware-call-row"><input id="device-speech" type="text" maxLength={1000} placeholder="Texto curto para o Termux:API" value={speech} onChange={(event) => setSpeech(event.target.value)} /><button className="button button-secondary" type="button" disabled={Boolean(busyAction) || !node?.online || !speech.trim()} onClick={() => reviewAction('speak', { text: speech.trim() }, 'Reproduzir texto no telefone', 'O Termux fala pelo altifalante local; o áudio não é encaminhado para a chamada.')}>{busyAction === 'speak' ? <LoaderCircle className="spin" size={15} /> : <Mic size={15} />} Falar</button></div></div>
      {pendingAction && <div className="hardware-approval-card" role="alert"><div className="approval-type-icon"><ShieldAlert size={17} /></div><div className="hardware-approval-copy"><strong>Confirmar uma vez</strong><span>{pendingAction.summary}</span><small>{pendingAction.warning}</small></div><div className="hardware-approval-actions"><button className="button button-secondary button-sm" type="button" onClick={() => { setPendingAction(null); setNotice('Ação cancelada; nada foi enviado.'); }} disabled={Boolean(busyAction)}>Cancelar</button><button className="button button-danger-quiet button-sm" type="button" onClick={approveAction} disabled={Boolean(busyAction) || !node?.online}>{busyAction ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />} Aprovar e enviar</button></div></div>}
      {command && <div className={`hardware-command-result status-${command.status}`}><strong>Comando {command.status}</strong><span>{command.result || `ID ${command.command_id?.slice(0, 10)}`}</span></div>}
      {notice && <p className="hardware-notice" role="status">{notice}</p>}
    </section>
  );
}

function ExternalAppComposers({ isNative }) {
  const [kind, setKind] = useState('email');
  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState('');
  const choices = [
    { id: 'email', label: 'E-mail' }, { id: 'calendar', label: 'Agenda' },
    { id: 'whatsapp', label: 'WhatsApp' }, { id: 'sms', label: 'SMS' }, { id: 'call', label: 'Chamada' },
  ];
  const launch = async (event) => {
    event.preventDefault();
    setNotice('');
    try {
      const target = buildExternalAppUrl({ kind, recipient, subject, body, eventDate });
      if (isNative) {
        const opened = await AppLauncher.openUrl({ url: target });
        if (!opened.completed) throw new Error('O Android não encontrou um app para abrir este compositor. Instale ou configure um app compatível.');
      } else {
        const opened = window.open(target, '_blank', 'noopener,noreferrer');
        if (!opened && !target.startsWith('mailto:') && !target.startsWith('tel:') && !target.startsWith('sms:')) throw new Error('O navegador bloqueou a abertura. Permita pop-ups e tente novamente.');
      }
      setNotice('Compositor aberto. Revise tudo lá; a Giselle não enviou nada.');
      setConfirmed(false);
    } catch (error) { setNotice(error.message || 'Não foi possível abrir um app compatível.'); }
  };
  return <section className="glass-card settings-card external-apps-card"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Smartphone size={18} /></div><div><span className="section-kicker">{isNative ? 'COMPOSITORES ANDROID' : 'APPS DO DISPOSITIVO'}</span><h2>Preparar uma ação noutro app</h2></div></div><p className="settings-copy">A Giselle só abre o compositor com os dados preenchidos. Você revisa e envia dentro do app. Chamadas abrem o discador; não são feitas automaticamente.</p><div className="external-app-tabs" role="group" aria-label="Escolher aplicativo">{choices.map((choice) => <button type="button" className={kind === choice.id ? 'selected' : ''} key={choice.id} onClick={() => { setKind(choice.id); setConfirmed(false); setNotice(''); }}>{choice.label}</button>)}</div><form onSubmit={launch} className="external-app-form"><label className="field-label" htmlFor="external-recipient">{kind === 'email' ? 'DESTINATÁRIO' : kind === 'calendar' ? 'LOCAL (OPCIONAL)' : 'NÚMERO INTERNACIONAL'}</label><input id="external-recipient" value={recipient} onChange={(event) => setRecipient(event.target.value)} maxLength={180} autoComplete="off" placeholder={kind === 'email' ? 'nome@exemplo.com' : kind === 'calendar' ? 'Local ou ligação' : '+258 84 123 4567'} />{kind === 'calendar' && <><label className="field-label" htmlFor="external-date">DATA E HORA</label><input id="external-date" type="datetime-local" value={eventDate} onChange={(event) => setEventDate(event.target.value)} /></>}<label className="field-label" htmlFor="external-subject">{kind === 'calendar' ? 'TÍTULO DO EVENTO' : 'ASSUNTO / TÍTULO'}</label><input id="external-subject" value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={180} placeholder={kind === 'calendar' ? 'Reunião' : 'Opcional para mensagens'} /><label className="field-label" htmlFor="external-body">{kind === 'call' ? 'NOTA (NÃO SERÁ ENVIADA)' : 'MENSAGEM / DETALHES'}</label><textarea id="external-body" value={body} onChange={(event) => setBody(event.target.value)} maxLength={2000} rows={3} placeholder="Escreva e revise o texto…" /><label className="external-confirm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Confirmo abrir o compositor/discador com os dados acima. Nada será enviado ou chamado por este app.</span></label><button className="button button-secondary" type="submit" disabled={!confirmed}><ExternalLink size={15} /> Abrir {choices.find((choice) => choice.id === kind)?.label} para revisão</button>{notice && <p className="external-app-notice" role="status">{notice}</p>}</form></section>;
}

function AppearanceSettings({ accentId, setAccentId, avatarMode, setAvatarMode, focusMode, setFocusMode }) {
  return <section className="glass-card settings-card appearance-settings"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Palette size={18} /></div><div><span className="section-kicker">PREFERÊNCIAS / ACESSIBILIDADE</span><h2>Aparência e foco</h2></div></div><p className="settings-copy">Personalize a cor de destaque, a representação da Giselle e a intensidade das animações.</p><div className="accent-options" role="group" aria-label="Cor de destaque">{ACCENT_OPTIONS.map((option) => <button key={option.id} type="button" className={accentId === option.id ? 'selected' : ''} onClick={() => setAccentId(option.id)} aria-label={`Usar cor ${option.name}`} aria-pressed={accentId === option.id} style={{ '--swatch': option.color }}><i /><span>{option.name}</span></button>)}</div><div className="avatar-options" role="group" aria-label="Modo de aparência"><button type="button" className={avatarMode === 'orb' ? 'selected' : ''} onClick={() => setAvatarMode('orb')}><NeuralOrb size={34} reduceMotion={focusMode} color={ACCENT_OPTIONS.find((option) => option.id === accentId)?.color || ACCENT_OPTIONS[0].color} /> Núcleo neural</button><button type="button" className={avatarMode === 'humanoid' ? 'selected' : ''} onClick={() => setAvatarMode('humanoid')}><AgentAvatar mode="humanoid" size={32} color={ACCENT_OPTIONS.find((option) => option.id === accentId)?.color || ACCENT_OPTIONS[0].color} /> Humanoide</button></div><label className="focus-toggle"><input type="checkbox" checked={focusMode} onChange={(event) => setFocusMode(event.target.checked)} /><span><strong>Modo Foco (ADHD-friendly)</strong><small>Reduz animações, tira painéis laterais da conversa e simplifica sugestões. Não é uma função médica.</small></span><Focus size={18} /></label></section>;
}

function VoiceIdentityNotice() {
  return <section className="glass-card settings-card voice-identity-card"><div className="settings-card-title"><div className="settings-symbol"><Mic size={18} /></div><div><span className="section-kicker">PROTEÇÃO DE VOZ</span><h2>Voice ID e palavra de ativação</h2></div><span className="settings-state"><i /> NÃO ATIVO</span></div><p className="settings-copy">O reconhecimento de fala atual transcreve somente quando você toca no microfone; ele não identifica quem está falando. Voice ID confiável e wake word offline exigem um modelo de locutor local e serviço de microfone contínuo Android, ainda não integrados. A Giselle não usará voz como autenticação.</p></section>;
}

function SettingsView({ isNative, apiBase, setApiBase, onSaveApiBase, token, setToken, showToken, setShowToken, tokenInputRef, onSave, onForget, health, providerStatus, browserStatus, onRefresh, approvals, accentId, setAccentId, avatarMode, setAvatarMode, focusMode, setFocusMode }) {
  return (
    <div className="view settings-view">
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> PREFERÊNCIAS / PRIVACIDADE</div><h1>Seu espaço, <span>suas regras.</span></h1><p className="page-subtitle">Conexões e limites ficam sob seu controle.</p></div></div>
      <div className="settings-grid">
        {isNative && <section className="glass-card settings-card native-api-settings"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Globe2 size={18} /></div><div><span className="section-kicker">APLICAÇÃO ANDROID</span><h2>Servidor da Giselle</h2></div></div><p className="settings-copy">Informe a origem HTTPS do backend publicado (por exemplo, seu Space Hugging Face). O endereço fica neste dispositivo; tokens são configurados separadamente.</p><form onSubmit={onSaveApiBase}><label className="field-label" htmlFor="native-api-base">URL DO BACKEND <span>HTTPS obrigatório</span></label><div className="token-input-wrap"><input id="native-api-base" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck="false" maxLength={256} value={apiBase} onChange={(event) => setApiBase(event.target.value)} placeholder="https://seu-space.hf.space" /></div><div className="settings-actions"><button className="button button-primary" type="submit"><LockKeyhole size={15} /> Guardar servidor</button></div></form><div className="settings-notice"><ShieldCheck size={16} /><span>O servidor deve permitir a origem HTTPS localhost do Capacitor em CORS. Não use HTTP público.</span></div></section>}
        <HardwareBridge token={token} />
        <AppearanceSettings accentId={accentId} setAccentId={setAccentId} avatarMode={avatarMode} setAvatarMode={setAvatarMode} focusMode={focusMode} setFocusMode={setFocusMode} />
        <VoiceIdentityNotice />
        <ExternalAppComposers isNative={isNative} />
        <section className="glass-card settings-card token-settings-card"><div className="settings-card-title"><div className="settings-symbol"><KeyRound size={18} /></div><div><span className="section-kicker">CONTROLE DO NAVEGADOR</span><h2>Token da sessão segura</h2></div><span className={`settings-state ${token ? 'state-connected' : ''}`}><i />{token ? 'CONECTADO' : 'NÃO CONFIGURADO'}</span></div><p className="settings-copy">O token protege os comandos enviados ao navegador remoto. Ele fica somente nesta aba do navegador (<code>sessionStorage</code>) e não é enviado à IA.</p><form onSubmit={onSave}><label className="field-label" htmlFor="browser-token">BROWSER_API_TOKEN <span>mín. 32 caracteres</span></label><div className="token-input-wrap"><input id="browser-token" ref={tokenInputRef} type={showToken ? 'text' : 'password'} value={token} onChange={(event) => setToken(event.target.value)} placeholder="Cole seu token de acesso…" autoComplete="off"/><button type="button" onClick={() => setShowToken(!showToken)} aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}>{showToken ? <EyeOff size={17} /> : <Eye size={17} />}</button></div><div className="settings-actions"><button className="button button-primary" type="submit"><LockKeyhole size={15} /> Guardar nesta sessão</button>{token && <button className="button button-danger-quiet" type="button" onClick={onForget}><X size={15} /> Desconectar</button>}</div></form><div className="settings-notice"><ShieldCheck size={16} /><span>Não reutilize a senha VNC. Não há chave paga da IA nesta configuração.</span></div></section>
        <section className="glass-card settings-card status-settings"><div className="settings-card-title"><div className="settings-symbol settings-symbol-green"><Activity size={18} /></div><div><span className="section-kicker">SERVIÇOS E LIGAÇÕES</span><h2>Estado do sistema</h2></div><IconButton icon={RefreshCw} label="Atualizar estado" onClick={onRefresh} /></div><div className="service-row"><div className="service-icon"><Zap size={16} /></div><div><strong>API Giselle</strong><small>Conexão com o backend</small></div><span className={`service-pill ${health === 'online' ? 'service-live' : ''}`}><i />{health === 'online' ? 'ATIVA' : health === 'checking' ? 'A VERIFICAR' : 'INDISPONÍVEL'}</span></div><div className="service-row"><div className="service-icon"><Sparkles size={16} /></div><div><strong>Gateway de IA</strong><small>{providerStatusHint(providerStatus)}</small></div><span className={`service-pill ${providerStatus === 'online' ? 'service-live' : providerStatus === 'offline' || providerStatus === 'rate-limited' ? 'service-warn' : ''}`}><i />{providerStatusLabel(providerStatus)}</span></div><div className="service-row"><div className="service-icon"><Globe2 size={16} /></div><div><strong>Playwright Chromium</strong><small>Display virtual :99 · noVNC</small></div><span className={`service-pill ${browserStatus?.started ? 'service-live' : ''}`}><i />{browserStatus?.started ? 'ATIVO' : health === 'token-needed' ? 'TOKEN INVÁLIDO' : token ? 'SOB DEMANDA' : 'PROTEGIDO'}</span></div><div className="service-row"><div className="service-icon"><ShieldCheck size={16} /></div><div><strong>Centro de aprovações</strong><small>Ações pendentes</small></div><span className="count-tag">{approvals.toString().padStart(2, '0')}</span></div></section>
        <section className="glass-card settings-card preference-card"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Laptop size={18} /></div><div><span className="section-kicker">DISPOSITIVO</span><h2>Pronto para mobile</h2></div></div><p className="settings-copy">A interface prioriza navegação por toque e mantém controles principais ao alcance do polegar. Nenhum serviço Google é necessário.</p><div className="device-spec-row"><span>CLIENTE</span><strong>React 18 · Tailwind</strong></div><div className="device-spec-row"><span>CANAL</span><strong>HTTPS recomendado</strong></div><div className="device-spec-row"><span>APROVAÇÕES NA FILA</span><strong>{approvals}</strong></div></section>
      </div>
      <div className="settings-footer"><span>GISELLE / PRIVACY BY DESIGN</span><span>API TOKENS NUNCA SÃO INCLUÍDOS EM PROMPTS</span></div>
    </div>
  );
}
