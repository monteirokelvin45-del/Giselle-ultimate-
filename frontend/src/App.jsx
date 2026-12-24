import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  API_BASE_STORAGE_KEY, describeApiFailure, hasConfiguredServer, normalizeApiBase, resolveApiUrl,
} from './api-base.js';
import { buildSpaceFrame } from './space-frame.js';
import {
  Activity, AppWindow, ArrowRight, ArrowUpRight, BadgeCheck, Calculator, Check,
  CheckCircle2, ChevronDown, Clock3, Command, Compass, ExternalLink,
  Eye, EyeOff, Globe2, Home, KeyRound, Laptop, LoaderCircle, LockKeyhole,
  Mic, MicOff, MousePointer2, Phone, Plane, Plus, RefreshCw, Search, Smartphone,
  Send, Settings2, ShieldAlert, ShieldCheck, Sparkles, SquareArrowOutUpRight,
  Trash2, X, Zap,
} from 'lucide-react';

const API_TOKEN_KEY = 'giselle-browser-token';
const isNativeApp = () => Capacitor.isNativePlatform();
const configuredServerBase = () => {
  try { return normalizeApiBase(localStorage.getItem(API_BASE_STORAGE_KEY) || ''); } catch { return ''; }
};
const backendUrl = (path) => resolveApiUrl(path, {
  native: isNativeApp(),
  baseUrl: localStorage.getItem(API_BASE_STORAGE_KEY) || '',
});
const SPACE_OPERATIONS = new Set(['sum', 'multiply', 'divide', 'per_person', 'currency_convert']);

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
  { id: 'browser', label: 'Visor', icon: Globe2 },
  { id: 'spaces', label: 'Espaços', icon: AppWindow },
];

async function apiRequest(path, options = {}, token = '') {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(backendUrl(path), { ...options, headers });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok && response.status !== 202) {
    const message = typeof data === 'object'
      ? data?.detail?.message || data?.detail || data?.message || `Falha ${response.status}`
      : data || `Falha ${response.status}`;
    const error = new Error(typeof message === 'string' ? message : JSON.stringify(message));
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return { data, status: response.status };
}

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
    <button className={`nav-item ${active ? 'nav-item-active' : ''}`} onClick={onClick} type="button">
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
  const [browserStatus, setBrowserStatus] = useState(null);
  const [sessionId, setSessionId] = useState(() => sessionStorage.getItem('giselle-browser-session') || '');
  const [snapshot, setSnapshot] = useState(null);
  const [url, setUrl] = useState('https://example.com');
  const [browserBusy, setBrowserBusy] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [voiceListening, setVoiceListening] = useState(false);
  const [spaces, setSpaces] = useState(readSavedSpaces);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [spacePrompt, setSpacePrompt] = useState('');
  const [spaceBusy, setSpaceBusy] = useState(false);
  const voiceRecognitionRef = useRef(null);
  const [messages, setMessages] = useState([
    { id: 'welcome', role: 'assistant', content: 'Olá! Sou a Giselle. Posso ajudar a pesquisar, comparar e organizar tarefas — sempre com você no controle das decisões importantes.' },
  ]);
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
    // A native build with no server configured is not an "offline API": nothing
    // can be reached yet, and saying otherwise sent users hunting for a outage.
    if (!hasConfiguredServer({ native: isNativeApp() })) {
      setHealth('unconfigured');
      setBrowserStatus(null);
      return;
    }
    try {
      const healthResponse = await fetch(backendUrl('/healthz'));
      setHealth(healthResponse.ok ? 'online' : 'offline');
    } catch {
      setHealth('offline');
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

  const sendMessage = async (event) => {
    event?.preventDefault();
    const content = chatInput.trim();
    if (!content || chatBusy) return;
    if (!hasConfiguredServer({ native: isNativeApp() })) {
      // Ask for the one missing thing instead of pretending the AI failed.
      setMessages((current) => [...current, {
        id: crypto.randomUUID(), role: 'user', content,
      }, {
        id: crypto.randomUUID(), role: 'assistant', failed: true,
        content: 'A Giselle ainda não sabe onde fica o servidor. Informe a origem HTTPS do backend em Configurações e tente de novo — nenhuma mensagem saiu deste aparelho.',
        activity: [
          { label: 'Pedido recebido pelo cockpit', status: 'done' },
          { label: 'Nenhum pedido foi enviado — falta configurar o servidor', status: 'failed' },
        ],
      }]);
      setChatInput('');
      navTo('settings');
      notify('Configure o URL do servidor para conversar.', 'error');
      return;
    }
    const userMessage = { id: crypto.randomUUID(), role: 'user', content };
    const assistantId = crypto.randomUUID();
    const prior = messages.filter((message) => !message.pending).slice(-12).map(({ role, content: text }) => ({ role, content: text }));
    setMessages((current) => [...current, userMessage, {
      id: assistantId, role: 'assistant', content: '', pending: true,
      activity: [
        { label: 'Pedido recebido pelo cockpit', status: 'done' },
        { label: 'Aguardando resposta do serviço solicitado', status: 'active' },
      ],
    }]);
    setChatInput('');
    setChatBusy(true);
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
        const narrative = failureNarrative(error);
        const lastStep = narrative.attempted
          ? { label: 'Geração ou validação do Espaço falhou', status: 'failed' }
          : narrative.activity[1];
        setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: `Não consegui criar o Espaço. ${narrative.headline} ${narrative.detail}`, pending: false, failed: true, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, lastStep] } : message));
        notify(narrative.headline, 'error');
        if (narrative.needsServer) navTo('settings');
      } finally {
        setChatBusy(false);
        setSpaceBusy(false);
      }
      return;
    }
    try {
      const result = await apiRequest('/api/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: 'qwen-coder',
          messages: [
            { role: 'system', content: 'Você é Giselle, uma assistente concisa, útil e cuidadosa. Responda em português claro. Nunca afirme que realizou ações na web que não foram executadas. Solicite aprovação humana antes de compras, pagamentos ou reservas.' },
            ...prior,
            { role: 'user', content },
          ],
          temperature: 0.65,
          max_tokens: 900,
        }),
      });
      const answer = result.data?.choices?.[0]?.message?.content || 'Não recebi texto do provedor. Tente novamente.';
      setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: answer, pending: false, activity: [{ label: 'Pedido recebido pelo cockpit', status: 'done' }, { label: 'Gateway Pollinations respondeu', status: 'done' }, { label: 'Resposta adicionada à conversa', status: 'done' }] } : message));
    } catch (error) {
      const narrative = failureNarrative(error);
      setMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: narrative.content, pending: false, failed: true, activity: narrative.activity } : message));
      if (narrative.needsServer) navTo('settings');
    } finally {
      setChatBusy(false);
    }
  };

  useEffect(() => {
    try { localStorage.setItem('giselle-spaces', JSON.stringify(spaces)); } catch { notify('Armazenamento local cheio; exporte ou remova alguns Espaços.', 'error'); }
  }, [spaces, notify]);

  useEffect(() => () => {
    try { voiceRecognitionRef.current?.abort(); } catch { /* Recognition may already have ended. */ }
  }, []);

  const toggleVoiceDictation = () => {
    if (voiceListening) {
      voiceRecognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      notify('Ditado por voz não está disponível neste navegador. Você ainda pode digitar.', 'error');
      return;
    }
    const recognition = new Recognition();
    voiceRecognitionRef.current = recognition;
    recognition.lang = 'pt-BR';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) setChatInput((current) => `${current}${current ? ' ' : ''}${transcript}`);
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted' && event.error !== 'no-speech') notify(`Ditado indisponível: ${event.error}`, 'error');
    };
    recognition.onend = () => { setVoiceListening(false); voiceRecognitionRef.current = null; };
    try {
      recognition.start();
      setVoiceListening(true);
    } catch {
      notify('Não foi possível iniciar o microfone. Verifique a permissão do navegador.', 'error');
    }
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
  const connectionLabel = health === 'online' ? 'Sistema ativo' : health === 'checking' ? 'A ligar…' : health === 'token-needed' ? 'Token necessário' : health === 'unconfigured' ? 'Servidor não configurado' : 'API offline';
  const serverReady = health === 'online' || health === 'checking' || health === 'token-needed';
  // One place turns a thrown error into an honest transcript: a config problem
  // never gets reported as a gateway problem.
  const failureNarrative = (error) => {
    const info = describeApiFailure(error, { baseUrl: configuredServerBase() });
    return {
      content: `${info.headline} ${info.detail}`,
      activity: [
        { label: 'Pedido recebido pelo cockpit', status: 'done' },
        info.attempted
          ? { label: info.kind === 'network' ? 'Servidor inacessível — nenhum pacote respondeu' : `Backend respondeu com erro${typeof error?.status === 'number' ? ` ${error.status}` : ''}`, status: 'failed' }
          : { label: 'Nenhum pedido foi enviado — falta configurar o servidor', status: 'failed' },
      ],
      needsServer: info.kind === 'config',
    };
  };

  return (
    <div className="app-shell">
      <div className="ambient ambient-a" />
      <div className="ambient ambient-b" />
      <aside className="sidebar">
        <div className="brand-lockup">
          <BrandMark />
          <div><strong>giselle</strong><span>AGENT COCKPIT <i>03</i></span></div>
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav className="desktop-nav" aria-label="Navegação principal">
          {NAV_ITEMS.map((item) => <NavButton key={item.id} item={item} active={activeTab === item.id} onClick={() => navTo(item.id)} badge={item.id === 'approvals' ? approvals.length : 0} />)}
          <NavButton item={{ id: 'settings', label: 'Configurações', icon: Settings2 }} active={activeTab === 'settings'} onClick={() => navTo('settings')} />
        </nav>
        <div className="sidebar-spacer" />
        <div className="side-status-card">
          <div className="status-card-top"><span className={`status-dot ${health === 'online' ? 'is-live' : ''}`} /><span>{connectionLabel}</span><Activity size={14} /></div>
          <div className="status-card-line"><span>IA keyless</span><span className="status-value">$0.00</span></div>
          <div className="status-card-line"><span>Display</span><span className="status-value">:99</span></div>
          <div className="tiny-progress"><span /></div>
          <p>Seu espaço privado, sob seu controle.</p>
        </div>
        <button className="device-chip" onClick={() => navTo('settings')} type="button">
          <div className="device-icon"><Laptop size={17} /></div>
          <span><strong>Dispositivo local</strong><small>HUAWEI · EMUI 12</small></span>
          <ChevronDown size={15} />
        </button>
        <div className="sidebar-footer">GISELLE SYSTEMS <span>v0.3.0</span></div>
      </aside>

      <main className="main-shell">
        <header className="topbar">
          <button className="mobile-brand" onClick={() => navTo('home')} aria-label="Ir ao cockpit"><BrandMark small /><span>giselle</span></button>
          <div className="breadcrumb"><span>WORKSPACE</span><ArrowRight size={13} /><strong>{activeLabel}</strong></div>
          <div className="topbar-actions">
            <button type="button" className={`system-pill system-pill-button ${health === 'online' ? 'system-pill-live' : ''}`} onClick={() => (health === 'online' ? refreshBrowserStatus() : navTo('settings'))} title={health === 'online' ? 'Reverificar' : 'Abrir configurações'}><span className="status-dot" />{connectionLabel}</button>
            <button className="approval-topbar-button" onClick={() => navTo('approvals')} type="button"><ShieldCheck size={15} /><span>Aprovações</span>{approvals.length > 0 && <i>{approvals.length}</i>}</button>
            <button className="topbar-avatar" onClick={() => navTo('settings')} aria-label="Configurações"><span>G</span></button>
          </div>
        </header>

        <div className="main-content">
          {activeTab === 'home' && (
            <HomeView
              messages={messages} input={chatInput} setInput={setChatInput} onSubmit={sendMessage}
              busy={chatBusy} chatScrollRef={chatScrollRef} onNavigate={navTo} approvals={approvals} token={token}
              onApprovalDecision={decideApproval} approvalBusy={approvalBusy} onViewApproval={viewApprovalScreen}
              health={health} browserStatus={browserStatus} onRefresh={refreshBrowserStatus}
              onVoice={toggleVoiceDictation} voiceListening={voiceListening}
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
          {activeTab === 'settings' && (
            <SettingsView
              isNative={isNativeApp()} apiBase={apiBaseInput} setApiBase={setApiBaseInput} onSaveApiBase={saveApiBase}
              token={tokenDraft} setToken={setTokenDraft} showToken={showToken} setShowToken={setShowToken}
              tokenInputRef={tokenInputRef} onSave={saveToken} onForget={forgetToken}
              health={health} browserStatus={browserStatus} onRefresh={refreshBrowserStatus}
              approvals={approvals.length}
            />
          )}
        </div>
      </main>

      <nav className="mobile-nav" aria-label="Navegação móvel">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return <button type="button" key={item.id} className={activeTab === item.id ? 'mobile-nav-active' : ''} onClick={() => navTo(item.id)}>
            <span className="mobile-nav-icon"><Icon size={20} strokeWidth={1.8} />{item.id === 'spaces' && spaces.length > 0 && <i>{spaces.length}</i>}</span><small>{item.label}</small>
          </button>;
        })}
      </nav>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}

function HomeView({ messages, input, setInput, onSubmit, busy, chatScrollRef, onNavigate, approvals, token, onApprovalDecision, approvalBusy, onViewApproval, health, browserStatus, onRefresh, onVoice, voiceListening }) {
  const suggestions = [
    { icon: Search, label: 'Pesquisar um produto', prompt: 'Ajude-me a comparar opções para ' },
    { icon: Plane, label: 'Planejar uma viagem', prompt: 'Ajude-me a pesquisar voos de Maputo para ' },
    { icon: Globe2, label: 'Explorar a web', prompt: 'Pesquise e resuma informações sobre ' },
  ];
  return (
    <div className="view home-view">
      <div className="home-heading-row">
        <div><div className="eyebrow"><span className="eyebrow-line" /> PERSONAL AI WORKSPACE</div><h1>Bom ter você <span>por aqui.</span></h1><p className="page-subtitle">Um espaço de trabalho mais inteligente. Você decide, Giselle executa.</p></div>
        <button className="subtle-icon-action" type="button" onClick={onRefresh} aria-label="Atualizar estado"><RefreshCw size={16} /><span>Atualizar</span></button>
      </div>
      {health === 'unconfigured' && <div className="inline-warning server-setup-notice"><Globe2 size={18} /><div><strong>Conecte a Giselle ao seu servidor</strong><span>Informe a origem HTTPS do backend (por exemplo o seu Space). Nenhuma mensagem sai deste aparelho até isso acontecer.</span></div><button className="button button-secondary button-sm" onClick={() => onNavigate('settings')} type="button">Configurar <ArrowRight size={14} /></button></div>}
      <div className="home-grid">
        <section className="chat-card glass-card">
          <div className="card-head chat-card-head"><div className="agent-avatar"><BrandMark small /></div><div><strong>Converse com Giselle</strong><span><span className={`status-dot ${health === 'online' ? 'is-live' : ''}`} /> IA keyless · sem API paga</span></div><div className="model-chip"><span className="model-spark">✳</span> QWEN-CODER <ChevronDown size={13} /></div></div>
          <div className="chat-scroll" ref={chatScrollRef} aria-live="polite">
            {messages.map((message) => <ChatMessage key={message.id} message={message} />)}
            {busy && <div className="chat-message assistant-message"><div className="message-avatar"><BrandMark small /></div><div className="message-body"><span className="message-name">GISELLE <i>AGENT</i></span><div className="thinking-indicator"><span /><span /><span /> <em>Organizando uma resposta…</em></div></div></div>}
          </div>
          {messages.length < 3 && <div className="suggestion-row">{suggestions.map(({ icon: Icon, label, prompt }) => <button key={label} onClick={() => setInput(prompt)} type="button"><Icon size={14} />{label}<ArrowUpRight size={13} /></button>)}</div>}
          <form className="chat-composer" onSubmit={onSubmit}>
            <textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSubmit(event); } }} placeholder="Escreva sua próxima ideia…" rows={1} aria-label="Mensagem para Giselle" />
            <div className="composer-bottom"><span><Command size={13} /> Enter para enviar <i>·</i> Shift + Enter para nova linha</span><div className="composer-actions"><button type="button" className={`voice-button ${voiceListening ? 'voice-button-active' : ''}`} onClick={onVoice} aria-label={voiceListening ? 'Parar ditado' : 'Iniciar ditado por voz'} title={voiceListening ? 'Parar ditado' : 'Falar em português'}>{voiceListening ? <MicOff size={16} /> : <Mic size={16} />}</button><button type="submit" className="send-button" disabled={!input.trim() || busy} aria-label="Enviar mensagem"><Send size={17} /></button></div></div>
          </form>
          <div className="chat-disclaimer"><ShieldCheck size={13} /> Ações sensíveis exigem aprovação. O ditado depende do navegador e pode usar serviço externo.</div>
        </section>

        <aside className="home-side-column">
          <div className="browser-status-card glass-card">
            <div className="section-kicker"><span>AMBIENTE DE NAVEGAÇÃO</span><span className={`mini-indicator ${browserStatus?.started ? 'mini-indicator-live' : ''}`} /></div>
            <div className={`browser-visual ${browserStatus?.started ? 'browser-visual-live' : ''}`}>{browserStatus?.started ? <><iframe title="Visor noVNC ao vivo" src={backendUrl('/vnc/')} allow="clipboard-read; clipboard-write; fullscreen" /><span className="live-takeover-label"><MousePointer2 size={12} /> TOQUE PARA ASSUMIR</span></> : <><div className="browser-visual-grid" /><div className="browser-orbit browser-orbit-a" /><div className="browser-orbit browser-orbit-b" /><div className="browser-center"><Globe2 size={28} strokeWidth={1.3} /><span>PLAYWRIGHT</span></div><div className="browser-coord coord-top">DISPLAY :99 · 1280×720</div><div className="browser-coord coord-bottom">CHROMIUM · ISOLADO</div></>}</div>
            <div className="browser-card-bottom"><div><strong>{browserStatus?.active_sessions || 0}<small> / {browserStatus?.max_sessions || 2}</small></strong><span>sessões ativas</span></div><button className="circle-arrow" onClick={() => onNavigate('browser')} aria-label="Abrir navegador"><ArrowUpRight size={18} /></button></div>
          </div>
          <button className="approval-teaser glass-card" type="button" onClick={() => onNavigate('approvals')}>
            <span className="approval-teaser-icon"><ShieldCheck size={18} /></span><span className="approval-teaser-copy"><strong>Centro de aprovações</strong><small>{approvals.length ? `${approvals.length} ação${approvals.length > 1 ? 'ões' : ''} aguardando` : 'Você mantém a palavra final'}</small></span><span className="approval-count">{String(approvals.length).padStart(2, '0')}</span><ArrowRight className="approval-arrow" size={15} />
          </button>
          <div className="system-note"><div className="system-note-icon"><Zap size={15} /></div><p><strong>IA sem custo de API.</strong> As respostas dependem da disponibilidade do gateway público Pollinations.</p><span className={`system-note-state ${health === 'online' ? '' : 'state-warn'}`}>{health === 'online' ? 'LIVE' : 'CHECK'}</span></div>
        </aside>
      </div>
      {approvals.length > 0 && <section className="dashboard-critical-approval"><div className="dashboard-approval-heading"><span className="section-kicker">🚨 APROVAÇÃO CRÍTICA · {approvals.length} PENDENTE{approvals.length === 1 ? '' : 'S'}</span><button className="subtle-icon-action" type="button" onClick={() => onNavigate('approvals')}>Ver fila <ArrowRight size={14} /></button></div><ApprovalCard approval={approvals[0]} busy={approvalBusy === approvals[0].id} onDecision={onApprovalDecision} token={token} onView={onViewApproval} /></section>}
      <div className="home-footer-note"><span>GISELLE / YOUR AUTONOMOUS WORKSPACE</span><span>PRIVACIDADE PRIMEIRO <span className="footer-dot" /> HUMAN-IN-THE-LOOP</span></div>
    </div>
  );
}

function ChatMessage({ message }) {
  const isAssistant = message.role === 'assistant';
  return (
    <div className={`chat-message ${isAssistant ? 'assistant-message' : 'user-message'}`}>
      {isAssistant ? <div className="message-avatar"><BrandMark small /></div> : <div className="user-avatar">EU</div>}
      <div className="message-body">
        <span className="message-name">{isAssistant ? <>GISELLE <i>AGENT</i></> : 'VOCÊ'}</span>
        <div className={`message-bubble ${message.failed ? 'message-failed' : ''}`}>{message.content}</div>
        {message.activity?.length > 0 && <details className="thought-stream" open={message.pending}>
          <summary><Activity size={13} /><span>FLUXO DA SOLICITAÇÃO</span><small>{message.pending ? 'EM CURSO' : `${message.activity.length} EVENTOS`}</small><ChevronDown size={13} /></summary>
          <ol>{message.activity.map((event, index) => <li className={`stream-${event.status}`} key={`${event.label}-${index}`}><span className="stream-marker">{event.status === 'active' ? <LoaderCircle className="spin" size={12} /> : event.status === 'failed' ? <X size={12} /> : <Check size={12} />}</span><span>{event.label}</span></li>)}</ol>
          <p>Mostramos eventos operacionais verificáveis, não o raciocínio interno privado do modelo.</p>
        </details>}
      </div>
    </div>
  );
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
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> WEB AUTOMATION / LIVE</div><h1>O mundo lá fora, <span>sob controle.</span></h1><p className="page-subtitle">Pesquise lojas e viagens numa sessão isolada. Cada passo importante continua sendo seu.</p></div><div className="browser-status-pill"><span className={`status-dot ${status?.started ? 'is-live' : ''}`} />{status?.started ? 'NAVEGADOR ATIVO' : 'AGUARDANDO SESSÃO'}</div></div>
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
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> HUMAN-IN-THE-LOOP / 03</div><h1>Você tem a <span>palavra final.</span></h1><p className="page-subtitle">A Giselle pode preparar o próximo passo. Só você pode autorizá-lo.</p></div><button className="subtle-icon-action" onClick={onRefresh} disabled={!token}><RefreshCw size={16} /><span>Atualizar fila</span></button></div>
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

function SettingsView({ isNative, apiBase, setApiBase, onSaveApiBase, token, setToken, showToken, setShowToken, tokenInputRef, onSave, onForget, health, browserStatus, onRefresh, approvals }) {
  return (
    <div className="view settings-view">
      <div className="view-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> PREFERÊNCIAS / PRIVACIDADE</div><h1>Seu espaço, <span>suas regras.</span></h1><p className="page-subtitle">Conexões e limites ficam sob seu controle.</p></div></div>
      <div className="settings-grid">
        {isNative && <section className="glass-card settings-card native-api-settings"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Globe2 size={18} /></div><div><span className="section-kicker">APLICAÇÃO ANDROID</span><h2>Servidor da Giselle</h2></div></div><p className="settings-copy">Informe a origem HTTPS do backend publicado (por exemplo, seu Space Hugging Face). O endereço fica neste dispositivo; tokens são configurados separadamente.</p><form onSubmit={onSaveApiBase}><label className="field-label" htmlFor="native-api-base">URL DO BACKEND <span>HTTPS obrigatório</span></label><div className="token-input-wrap"><input id="native-api-base" type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck="false" maxLength={256} value={apiBase} onChange={(event) => setApiBase(event.target.value)} placeholder="https://seu-space.hf.space" /></div><div className="settings-actions"><button className="button button-primary" type="submit"><LockKeyhole size={15} /> Guardar servidor</button></div></form><div className="settings-notice"><ShieldCheck size={16} /><span>O servidor deve permitir a origem HTTPS localhost do Capacitor em CORS. Não use HTTP público.</span></div></section>}
        <HardwareBridge token={token} />
        <section className="glass-card settings-card token-settings-card"><div className="settings-card-title"><div className="settings-symbol"><KeyRound size={18} /></div><div><span className="section-kicker">CONTROLE DO NAVEGADOR</span><h2>Token da sessão segura</h2></div><span className={`settings-state ${token ? 'state-connected' : ''}`}><i />{token ? 'CONECTADO' : 'NÃO CONFIGURADO'}</span></div><p className="settings-copy">O token protege os comandos enviados ao navegador remoto. Ele fica somente nesta aba do navegador (<code>sessionStorage</code>) e não é enviado à IA.</p><form onSubmit={onSave}><label className="field-label" htmlFor="browser-token">BROWSER_API_TOKEN <span>mín. 32 caracteres</span></label><div className="token-input-wrap"><input id="browser-token" ref={tokenInputRef} type={showToken ? 'text' : 'password'} value={token} onChange={(event) => setToken(event.target.value)} placeholder="Cole seu token de acesso…" autoComplete="off"/><button type="button" onClick={() => setShowToken(!showToken)} aria-label={showToken ? 'Ocultar token' : 'Mostrar token'}>{showToken ? <EyeOff size={17} /> : <Eye size={17} />}</button></div><div className="settings-actions"><button className="button button-primary" type="submit"><LockKeyhole size={15} /> Guardar nesta sessão</button>{token && <button className="button button-danger-quiet" type="button" onClick={onForget}><X size={15} /> Desconectar</button>}</div></form><div className="settings-notice"><ShieldCheck size={16} /><span>Não reutilize a senha VNC. Não há chave paga da IA nesta configuração.</span></div></section>
        <section className="glass-card settings-card status-settings"><div className="settings-card-title"><div className="settings-symbol settings-symbol-green"><Activity size={18} /></div><div><span className="section-kicker">SERVIÇOS LOCAIS</span><h2>Estado do sistema</h2></div><IconButton icon={RefreshCw} label="Atualizar estado" onClick={onRefresh} /></div><div className="service-row"><div className="service-icon"><Zap size={16} /></div><div><strong>API Giselle</strong><small>Gateway keyless · Pollinations</small></div><span className={`service-pill ${health === 'online' ? 'service-live' : ''}`}><i />{health === 'online' ? 'ONLINE' : health === 'checking' ? 'A VERIFICAR' : 'INDISPONÍVEL'}</span></div><div className="service-row"><div className="service-icon"><Globe2 size={16} /></div><div><strong>Playwright Chromium</strong><small>Display virtual :99 · noVNC</small></div><span className={`service-pill ${browserStatus?.started ? 'service-live' : ''}`}><i />{browserStatus?.started ? 'ATIVO' : health === 'token-needed' ? 'TOKEN INVÁLIDO' : token ? 'SOB DEMANDA' : 'PROTEGIDO'}</span></div><div className="service-row"><div className="service-icon"><ShieldCheck size={16} /></div><div><strong>Centro de aprovações</strong><small>Ações pendentes</small></div><span className="count-tag">{approvals.toString().padStart(2, '0')}</span></div></section>
        <section className="glass-card settings-card preference-card"><div className="settings-card-title"><div className="settings-symbol settings-symbol-purple"><Laptop size={18} /></div><div><span className="section-kicker">DISPOSITIVO</span><h2>Pronto para mobile</h2></div></div><p className="settings-copy">A interface prioriza navegação por toque e mantém controles principais ao alcance do polegar. Nenhum serviço Google é necessário.</p><div className="device-spec-row"><span>CLIENTE</span><strong>React 18 · Tailwind</strong></div><div className="device-spec-row"><span>CANAL</span><strong>HTTPS recomendado</strong></div><div className="device-spec-row"><span>APROVAÇÕES NA FILA</span><strong>{approvals}</strong></div></section>
      </div>
      <div className="settings-footer"><span>GISELLE / PRIVACY BY DESIGN</span><span>API TOKENS NUNCA SÃO INCLUÍDOS EM PROMPTS</span></div>
    </div>
  );
}
