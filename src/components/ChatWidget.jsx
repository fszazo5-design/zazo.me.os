import { useEffect, useRef, useState } from 'react'
import { Bot, Send, X, Phone } from 'lucide-react'

const CHATBOT_URL = (import.meta.env.VITE_CHATBOT_URL || '').replace(/\/+$/, '')
const WHATSAPP_URL = 'https://wa.me/201091288031'

const GREETING = 'أهلاً بيك في ZazoBrain 👋 اسألني عن الخدمات أو المشاريع، أو قولّي فكرتك.'

function newSessionId() {
  try {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID()
  } catch {
    // ignore and fall through to the time-based id
  }
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function getSessionId() {
  try {
    const saved = window.localStorage.getItem('zazo_chat_session')
    if (saved) return saved
    const created = newSessionId()
    window.localStorage.setItem('zazo_chat_session', created)
    return created
  } catch {
    return newSessionId()
  }
}

export default function ChatWidget() {
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([{ role: 'assistant', text: GREETING }])
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const logRef = useRef(null)
  const sessionRef = useRef(null)

  useEffect(() => {
    if (!sessionRef.current) sessionRef.current = getSessionId()
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [messages, loading, open])

  if (!CHATBOT_URL) return null

  async function send(event) {
    event.preventDefault()
    const text = value.trim()
    if (!text || loading) return
    setValue('')
    setError('')
    setMessages((prev) => [...prev, { role: 'user', text }])
    setLoading(true)
    try {
      const response = await fetch(`${CHATBOT_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, session: sessionRef.current }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'حصلت مشكلة مؤقتة')
      const answer = data.answer || data.reply
      if (!answer) throw new Error('مفيش رد، جرب تاني')
      setMessages((prev) => [...prev, { role: 'assistant', text: answer }])
    } catch (err) {
      setError(err.message || 'حصلت مشكلة في الاتصال')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end gap-3" dir="rtl">
      {open && (
        <div
          role="dialog"
          aria-label="محادثة مع عقل زازو"
          className="flex h-[26rem] w-[21rem] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-gray-200 dark:bg-gray-900 dark:ring-gray-800"
        >
          <div className="flex items-center gap-3 bg-gradient-to-l from-violet-600 to-blue-600 px-4 py-3 text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <Bot className="h-5 w-5" />
            </span>
            <span className="flex flex-col">
              <span className="text-sm font-black">عقل زازو</span>
              <span className="text-[11px] text-white/75">مساعد الموقع</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="ms-auto flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20"
              aria-label="إغلاق المحادثة"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div ref={logRef} className="flex-1 space-y-3 overflow-y-auto bg-gray-50 p-4 dark:bg-gray-950">
            {messages.map((message, index) => (
              <div
                key={index}
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-relaxed ${
                  message.role === 'user'
                    ? 'ms-auto bg-violet-600 text-white'
                    : 'bg-white text-gray-800 ring-1 ring-gray-200 dark:bg-gray-900 dark:text-gray-100 dark:ring-gray-800'
                }`}
              >
                {message.text}
              </div>
            ))}
            {loading && (
              <div className="max-w-[60%] rounded-2xl bg-white px-3 py-2 text-sm text-gray-500 ring-1 ring-gray-200 dark:bg-gray-900 dark:ring-gray-800">
                بيكتب...
              </div>
            )}
            {error && (
              <div className="rounded-2xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900">
                {error}
              </div>
            )}
          </div>

          <a
            href={WHATSAPP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 border-t border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:border-gray-800 dark:bg-gray-900 dark:text-emerald-400 dark:hover:bg-gray-800"
          >
            <Phone className="h-4 w-4" />
            تحب تكلمني على واتساب؟
          </a>

          <form onSubmit={send} className="flex gap-2 border-t border-gray-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
            <input
              value={value}
              onChange={(event) => setValue(event.target.value)}
              disabled={loading}
              placeholder="اكتب سؤالك..."
              className="min-w-0 flex-1 rounded-2xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-violet-400 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-100"
              aria-label="رسالتك"
            />
            <button
              type="submit"
              disabled={loading || !value.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-violet-600 text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="إرسال"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-blue-600 text-white shadow-2xl shadow-violet-600/40 transition hover:scale-105 active:scale-95"
        aria-label={open ? 'إغلاق المحادثة' : 'افتح محادثة مع عقل زازو'}
      >
        {open ? <X className="h-6 w-6" /> : <Bot className="h-6 w-6" />}
      </button>
    </div>
  )
}
