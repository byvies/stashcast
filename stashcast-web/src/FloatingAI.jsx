import { useState } from 'react';
import ReactMarkdown from 'react-markdown';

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
    <div style={{ position: 'fixed', bottom: '24px', right: '24px', zIndex: 1000 }}>
      {/* Pop-up Chat Box */}
      {isOpen && (
        <div style={{
          width: '380px',
          maxWidth: 'calc(100vw - 48px)',
          height: '500px',
          maxHeight: 'calc(100vh - 110px)',
          background: 'white',
          borderRadius: '12px',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.18)',
          border: '1px solid #c7d2fe',
          display: 'flex',
          flexDirection: 'column',
          marginBottom: '12px',
          overflow: 'hidden'
        }}>
          {/* Header */}
          <div style={{
            background: '#4f46e5',
            color: 'white',
            padding: '14px 16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}>
            <div>
              <div style={{ fontWeight: 'bold', fontSize: '15px' }}>StashCast AI Advisor</div>
              <div style={{ fontSize: '11px', opacity: 0.85 }}>Live inventory & 7-day ML assistant</div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'white',
                fontSize: '18px',
                cursor: 'pointer',
                padding: '2px 6px'
              }}
              aria-label="Close AI chat"
            >
              ✕
            </button>
          </div>

          {/* Response Area */}
          <div style={{
            flex: 1,
            padding: '14px',
            overflowY: 'auto',
            background: '#f8fafc',
            fontSize: '13px',
            lineHeight: '1.5'
          }}>
            {isThinking ? (
              <p style={{ color: '#64748b', margin: 0 }}>Analyzing store-wide ML forecasts...</p>
            ) : chatResponse ? (
              <ReactMarkdown>{chatResponse}</ReactMarkdown>
            ) : (
              <p style={{ color: '#64748b', margin: 0 }}>
                Ask anything about low stock, 7-day demand, or restock costs in RM—or click a quick prompt below.
              </p>
            )}
          </div>

          {/* Quick Prompts */}
          <div style={{
            padding: '10px 12px 6px',
            background: 'white',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px'
          }}>
            {QUICK_PROMPTS.map((promptText) => (
              <button
                key={promptText}
                type="button"
                disabled={isThinking}
                onClick={() => sendQuestion(promptText)}
                style={{
                  padding: '5px 9px',
                  fontSize: '11px',
                  background: '#eef2ff',
                  color: '#4338ca',
                  border: '1px solid #c7d2fe',
                  borderRadius: '14px',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                {promptText}
              </button>
            ))}
          </div>

          {/* Input Bar */}
          <form onSubmit={handleSubmit} style={{
            display: 'flex',
            gap: '8px',
            padding: '10px 12px',
            background: 'white',
            borderTop: '1px solid #f1f5f9'
          }}>
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask StashCast AI..."
              style={{
                flex: 1,
                padding: '9px 10px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '13px'
              }}
            />
            <button
              type="submit"
              disabled={isThinking}
              style={{
                padding: '9px 14px',
                background: '#4f46e5',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: '13px'
              }}
            >
              Send
            </button>
          </form>
        </div>
      )}

      {/* Floating Toggle Button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        style={{
          float: 'right',
          padding: '12px 18px',
          borderRadius: '999px',
          background: '#4f46e5',
          color: 'white',
          border: 'none',
          boxShadow: '0 6px 18px rgba(79, 70, 229, 0.4)',
          cursor: 'pointer',
          fontWeight: 'bold',
          fontSize: '14px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}
      >
        <span>{isOpen ? '✕ Close AI' : '🤖 Ask StashCast AI'}</span>
      </button>
    </div>
  );
}