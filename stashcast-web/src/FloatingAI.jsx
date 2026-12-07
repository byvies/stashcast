import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import './FloatingAI.css';

const QUICK_PROMPTS = [
  "What will run out in the next 7 days?",
  "Generate a restock list with estimated RM cost",
  "Which top 3 items have the highest predicted demand?"
];

export default function FloatingAI() {
  const [isOpen, setIsOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatResponse, setChatResponse] = useState('');
  const [isThinking, setIsThinking] = useState(false);

  async function sendQuestion(questionText) {
    if (!questionText.trim()) return;

    setChatInput(questionText);
    setIsThinking(true);
    setChatResponse('');

    try {
      const response = await fetch('http://localhost:8000/ask-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: questionText }),
      });

      if (!response.ok) throw new Error(`Server error: ${response.status}`);
      const data = await response.json();
      setChatResponse(data.answer);
    } catch (error) {
      console.error(error);
      setChatResponse('Error: Could not reach the AI backend. Check if FastAPI is running on port 8000.');
    }

    setIsThinking(false);
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendQuestion(chatInput);
  }

  return (
    <div id="floating-ai-container">
      {/* Pop-up Chat Box */}
      {isOpen && (
        <div id="floating-ai-panel">
          {/* Header */}
          <div id="floating-ai-header">
            <div id="floating-ai-header-info">
              <div id="floating-ai-title">StashCast AI Advisor</div>
              <div id="floating-ai-subtitle">Live inventory & 7-day ML assistant</div>
            </div>
            <button
              id="floating-ai-close-btn"
              onClick={() => setIsOpen(false)}
              aria-label="Close AI chat"
            >
              ✕
            </button>
          </div>

          {/* Response Area */}
          <div id="floating-ai-response-area">
            {isThinking ? (
              <p id="floating-ai-thinking" className="floating-ai-placeholder">Analyzing store-wide ML forecasts...</p>
            ) : chatResponse ? (
              <ReactMarkdown>{chatResponse}</ReactMarkdown>
            ) : (
              <p id="floating-ai-empty" className="floating-ai-placeholder">
                Ask anything about low stock, 7-day demand, or restock costs in RM—or click a quick prompt below.
              </p>
            )}
          </div>

          {/* Quick Prompts */}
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

          {/* Input Bar */}
          <form id="floating-ai-form" onSubmit={handleSubmit}>
            <input
              id="floating-ai-input"
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask StashCast AI..."
            />
            <button
              id="floating-ai-send-btn"
              type="submit"
              disabled={isThinking}
            >
              Send
            </button>
          </form>
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        id="floating-ai-toggle-btn"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span id="floating-ai-toggle-label">{isOpen ? '✕ Close AI' : '🤖 Ask StashCast AI'}</span>
      </button>
    </div>
  );
}