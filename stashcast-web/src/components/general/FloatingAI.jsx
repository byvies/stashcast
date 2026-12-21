import { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  MessageCircle,
  X,
  Send,
  Bot,
  User,
  Loader2,
  RotateCcw,
  CircleAlert,
} from 'lucide-react';
import { ML_API, mlFetch } from '@/lib/api';
import './FloatingAI.css';

const CHAT_STORAGE_KEY = 'stashcast_ai_messages';

const QUICK_PROMPTS = [
  'What will run out in the next 7 days?',
  'Generate a restock list with estimated RM cost',
  'Which top 3 items have the highest predicted demand?',
  'Which items are currently low stock or critical?',
];

export default function FloatingAI() {
  const [isOpen, setIsOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState(() => {
    try {
      const saved = sessionStorage.getItem(CHAT_STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isThinking, setIsThinking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [mlStatus, setMlStatus] = useState('checking'); // 'checking' | 'online' | 'offline'

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const msgCounterRef = useRef(Date.now());

  useEffect(() => {
    try {
      sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isThinking, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (inputRef.current) {
      inputRef.current.focus();
    }

    const controller = new AbortController();
    fetch(`${ML_API}/health`, { signal: controller.signal })
      .then((res) => setMlStatus(res.ok ? 'online' : 'offline'))
      .catch((err) => {
        if (err.name !== 'AbortError') setMlStatus('offline');
      });

    return () => controller.abort();
  }, [isOpen]);

  async function sendQuestion(questionText) {
    const trimmed = String(questionText || '').trim();
    if (!trimmed || isThinking) return;

    const recentHistory = messages
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    msgCounterRef.current += 1;
    const userMsg = {
      id: `user-${msgCounterRef.current}`,
      role: 'user',
      content: trimmed,
    };

    setChatInput('');
    setErrorMsg('');
    setMessages((prev) => [...prev, userMsg]);
    setIsThinking(true);

    try {
      const response = await mlFetch('/ask-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, history: recentHistory }),
      });

      if (!response.ok) throw new Error(`Server error: ${response.status}`);
      const data = await response.json();

      msgCounterRef.current += 1;
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${msgCounterRef.current}`,
          role: 'assistant',
          content: data.answer || 'No response returned.',
        },
      ]);
    } catch (error) {
      console.error(error);
      setErrorMsg(
        'Could not reach the AI assistant. Check that the forecast service is running, then try again.'
      );
    } finally {
      setIsThinking(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendQuestion(chatInput);
  }

  function handleClearChat() {
    setMessages([]);
    setErrorMsg('');
    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  }

  return (
    <div id="floating-ai-container">
      {isOpen && (
        <div
          id="floating-ai-panel"
          role="dialog"
          aria-label="StashCast AI"
        >
          {/* Header */}
          <div id="floating-ai-header">
            <div id="floating-ai-header-info">
              <div className="floating-ai-title-row">
                <h3 id="floating-ai-title">StashCast AI</h3>
                {mlStatus !== 'checking' && (
                  <span
                    className="floating-ai-ml-badge"
                    title={
                      mlStatus === 'online'
                        ? 'Python ML forecasting engine connected'
                        : 'Python ML engine offline'
                    }
                  >
                    <span
                      className={`floating-ai-ml-dot ${
                        mlStatus === 'online' ? 'is-online' : 'is-offline'
                      }`}
                      aria-hidden="true"
                    />
                    <span>{mlStatus === 'online' ? 'ML Online' : 'ML Offline'}</span>
                  </span>
                )}
              </div>
              <p id="floating-ai-subtitle">Live Inventory &amp; ML Companion</p>
            </div>

            <div className="floating-ai-header-actions">
              {(messages.length > 0 || errorMsg) && (
                <button
                  type="button"
                  className="floating-ai-header-btn"
                  onClick={handleClearChat}
                  disabled={isThinking}
                  aria-label="Clear conversation"
                  title="Clear conversation"
                >
                  <RotateCcw aria-hidden="true" />
                </button>
              )}
              <button
                id="floating-ai-close-btn"
                type="button"
                className="floating-ai-header-btn"
                onClick={() => setIsOpen(false)}
                aria-label="Close AI chat"
              >
                <X aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Messages Area */}
          <div id="floating-ai-response-area">
            {messages.length === 0 && !isThinking && (
              <div id="floating-ai-empty">
                <h4 className="floating-ai-greeting-title">
                  Hi! I&apos;m your StashCast AI assistant
                </h4>
                <p className="floating-ai-greeting-subtitle">
                  Ask me about low stock, 7-day ML demand forecasts, restock costs in RM, or how to use StashCast.
                </p>
                <div id="floating-ai-quick-prompts">
                  {QUICK_PROMPTS.map((promptText, idx) => (
                    <button
                      key={promptText}
                      id={`floating-ai-prompt-${idx + 1}`}
                      className="floating-ai-prompt-btn"
                      type="button"
                      disabled={isThinking}
                      onClick={() => sendQuestion(promptText)}
                    >
                      {promptText}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => {
              const isUser = message.role === 'user';
              return (
                <div
                  key={message.id}
                  className={`floating-ai-msg-row ${isUser ? 'is-user' : 'is-assistant'}`}
                >
                  {!isUser && (
                    <div className="floating-ai-avatar is-bot" aria-hidden="true">
                      <Bot />
                    </div>
                  )}

                  <div className={`floating-ai-bubble ${isUser ? 'is-user' : 'is-assistant'}`}>
                    {isUser ? (
                      <span>{message.content}</span>
                    ) : (
                      <div className="floating-ai-markdown">
                        <ReactMarkdown>{message.content}</ReactMarkdown>
                      </div>
                    )}
                  </div>

                  {isUser && (
                    <div className="floating-ai-avatar is-user" aria-hidden="true">
                      <User />
                    </div>
                  )}
                </div>
              );
            })}

            {isThinking && (
              <div id="floating-ai-thinking" className="floating-ai-msg-row is-assistant">
                <div className="floating-ai-avatar is-bot" aria-hidden="true">
                  <Bot />
                </div>
                <div className="floating-ai-bubble is-assistant">
                  <div className="floating-ai-loading-row">
                    <Loader2 className="spin" aria-hidden="true" />
                    <span>Checking live ML forecasts…</span>
                  </div>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="alert alert-destructive floating-ai-error" role="alert">
                <CircleAlert aria-hidden="true" />
                <span className="alert-body">{errorMsg}</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <form id="floating-ai-form" onSubmit={handleSubmit}>
            <input
              id="floating-ai-input"
              ref={inputRef}
              type="text"
              aria-label="Ask StashCast AI"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about stock, forecasts, or restocks…"
              disabled={isThinking}
            />
            <button
              id="floating-ai-send-btn"
              type="submit"
              disabled={isThinking || !chatInput.trim()}
              aria-label="Send message"
            >
              {isThinking ? (
                <Loader2 className="spin" aria-hidden="true" />
              ) : (
                <Send aria-hidden="true" />
              )}
            </button>
          </form>
        </div>
      )}

      {/* Floating Action Button */}
      <button
        id="floating-ai-toggle-btn"
        type="button"
        className={isOpen ? 'is-open' : ''}
        aria-expanded={isOpen}
        aria-controls="floating-ai-panel"
        aria-label={isOpen ? 'Close AI chat' : 'Open AI chat'}
        onClick={() => setIsOpen(!isOpen)}
      >
        {isOpen ? (
          <X aria-hidden="true" />
        ) : (
          <MessageCircle aria-hidden="true" />
        )}
        <span id="floating-ai-toggle-label" className="sr-only">
          {isOpen ? 'Close AI' : 'Ask StashCast AI'}
        </span>
      </button>
    </div>
  );
}