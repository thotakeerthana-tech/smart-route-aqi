import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../context/LanguageContext';
import { buildTrip } from './TripShare';
import { townsAlong } from '../utils/towns';
import { sampleRoutePoints } from '../utils/hospitals';

const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8000' : 'https://smart-route-aqi3.onrender.com');

const UI = {
  'en-IN': ['Trip Assistant', 'Ask about your journey', 'Send', ['How long is my trip?', 'Which places will I pass?', 'Is the air safe for me?', 'Hospitals on the way?', 'Tourist places on the way?']],
  'hi-IN': ['यात्रा सहायक', 'अपनी यात्रा के बारे में पूछें', 'भेजें', ['मेरी यात्रा कितनी लंबी है?', 'रास्ते में कौन से शहर आएंगे?', 'क्या हवा मेरे लिए सुरक्षित है?', 'रास्ते में अस्पताल?', 'रास्ते में घूमने की जगहें?']],
  'te-IN': ['ప్రయాణ సహాయకుడు', 'మీ ప్రయాణం గురించి అడగండి', 'పంపు', ['నా ప్రయాణం ఎంత సమయం?', 'దారిలో ఏ ఊర్లు వస్తాయి?', 'గాలి నాకు సురక్షితమా?', 'దారిలో ఆసుపత్రులు?', 'దారిలో చూడదగ్గ ప్రదేశాలు?']],
  'kn-IN': ['ಪ್ರಯಾಣ ಸಹಾಯಕ', 'ನಿಮ್ಮ ಪ್ರಯಾಣದ ಬಗ್ಗೆ ಕೇಳಿ', 'ಕಳುಹಿಸಿ', ['ನನ್ನ ಪ್ರಯಾಣ ಎಷ್ಟು ಸಮಯ?', 'ದಾರಿಯಲ್ಲಿ ಯಾವ ಊರುಗಳಿವೆ?', 'ಗಾಳಿ ನನಗೆ ಸುರಕ್ಷಿತವೇ?', 'ದಾರಿಯಲ್ಲಿ ಆಸ್ಪತ್ರೆಗಳು?', 'ದಾರಿಯಲ್ಲಿ ನೋಡಬಹುದಾದ ಸ್ಥಳಗಳು?']],
  'ta-IN': ['பயண உதவியாளர்', 'உங்கள் பயணம் பற்றிக் கேளுங்கள்', 'அனுப்பு', ['என் பயணம் எவ்வளவு நேரம்?', 'வழியில் எந்த ஊர்கள் வரும்?', 'காற்று எனக்குப் பாதுகாப்பானதா?', 'வழியில் மருத்துவமனைகள்?', 'வழியில் சுற்றுலா இடங்கள்?']],
  'ml-IN': ['യാത്രാ സഹായി', 'നിങ്ങളുടെ യാത്രയെക്കുറിച്ച് ചോദിക്കൂ', 'അയക്കുക', ['എന്റെ യാത്ര എത്ര സമയം?', 'വഴിയിൽ ഏതൊക്കെ സ്ഥലങ്ങൾ?', 'വായു എനിക്ക് സുരക്ഷിതമാണോ?', 'വഴിയിലെ ആശുപത്രികൾ?', 'വഴിയിലെ കാണാൻ പറ്റിയ സ്ഥലങ്ങൾ?']],
};

const SHORT = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN', kn: 'kn-IN', ta: 'ta-IN', ml: 'ml-IN' };

const CSS = `.trip-chat-lang{color:#111827!important;background-color:#fff!important;border:0!important;border-radius:8px!important;min-height:0!important;padding:4px 28px 4px 8px!important;font-weight:600}
.trip-chat-lang option{color:#111827;background:#fff}`;

const green = { background: '#10b981', color: '#fff', border: 0, cursor: 'pointer', fontWeight: 700 };

export function TripChat({ routeData, index }) {
  const { languageCode, supportedLanguages } = useLanguage();
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState(languageCode);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const contextRef = useRef(null);
  const version = useRef(0);
  const end = useRef(null);
  const [title, placeholder, sendLabel, suggestions] = UI[lang] || UI['en-IN'];
  const options = supportedLanguages
    .map((l) => ({ ...l, code: SHORT[l.code] || l.code }))
    .filter((l) => UI[l.code]);

  useEffect(() => setLang(languageCode), [languageCode]);
  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [messages, busy]);
  // A different route means a new conversation.
  useEffect(() => {
    version.current += 1;
    contextRef.current = null;
    setMessages([]);
    setBusy(false);
  }, [routeData, index]);

  // Hospitals, tourist places and towns along the route (OpenStreetMap, looked up by the backend).
  const loadContext = () => {
    if (!contextRef.current) {
      const r = routeData.all_routes[index] || routeData.all_routes[0];
      const points = sampleRoutePoints(r.waypoints, 300);
      const v = version.current;
      contextRef.current = points.length < 2 ? Promise.resolve(null) : fetch(`${API}/chat/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ points }),
        signal: AbortSignal.timeout(90000),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((d) => { if (v === version.current && !d?.complete) contextRef.current = null; return d; })
        .catch(() => { if (v === version.current) contextRef.current = null; return null; });
    }
    return contextRef.current;
  };

  // Start the lookup as soon as the chat opens so the first answer is quick.
  useEffect(() => { if (open) loadContext(); }, [open, routeData, index]);

  const tripData = async () => {
    const r = routeData.all_routes[index] || routeData.all_routes[0];
    const { path, points, ...trip } = buildTrip(routeData, index);
    const c = await Promise.race([loadContext(), new Promise((resolve) => setTimeout(() => resolve(null), 30000))]);
    const known = townsAlong(r.waypoints, r.distance_meters / 1000);
    const towns = known.length ? known : (c?.towns || []);
    return {
      ...trip,
      airAlongRoute: points,
      placesOnTheWay: towns.map((t) => `${t.name} (${t.km} km)`),
      hospitals: (c?.hospitals || []).map((h) => ({
        name: h.name, near: h.place || undefined, kmFromStart: h.km, offRouteKm: h.off,
        phone: h.phone || undefined, emergency: h.emergency || undefined,
      })),
      touristPlaces: (c?.attractions || []).map((a) => ({ name: a.name, type: a.kind, kmFromStart: a.km, offRouteKm: a.off })),
      mapDataStatus: !c ? 'unavailable' : c.complete ? 'loaded' : 'partial',
    };
  };

  const send = async (question) => {
    const message = question.trim();
    if (!message || busy) return;
    const current = version.current;
    const history = messages.filter((m) => !m.error).slice(-6);
    setMessages((m) => [...m, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    let reply;
    try {
      const res = await fetch(`${API}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, language_code: lang, history, trip: await tripData() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `Error ${res.status}`);
      reply = { role: 'assistant', content: data.reply };
    } catch (e) {
      reply = { role: 'assistant', content: e.message, error: true };
    }
    if (current !== version.current) return;
    setMessages((m) => [...m, reply]);
    setBusy(false);
  };

  return createPortal(
    <>
      <style>{CSS}</style>
      {open && (
        <div style={{ position: 'fixed', right: 16, bottom: 84, zIndex: 4000, width: 'min(370px, calc(100vw - 32px))', height: 'min(520px, 70vh)', display: 'flex', flexDirection: 'column', background: '#fff', color: '#111827', borderRadius: 14, boxShadow: '0 10px 40px rgba(0,0,0,.45)', overflow: 'hidden', fontSize: 13 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 10, background: '#065f46', color: '#fff' }}>
            <b style={{ flex: 1 }}>{title}</b>
            <select aria-label="Language" className="trip-chat-lang" value={lang} onChange={(e) => setLang(e.target.value)}>
              {options.map((l) => <option key={l.code} value={l.code}>{l.nativeName || l.name}</option>)}
            </select>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ ...green, background: 'transparent' }}>✕</button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: 10 }}>
            {!messages.length && suggestions.map((s) => (
              <button type="button" key={s} onClick={() => send(s)} style={{ display: 'block', margin: '0 0 8px', padding: '7px 10px', borderRadius: 8, border: '1px solid #10b981', background: '#ecfdf5', color: '#065f46', cursor: 'pointer' }}>{s}</button>
            ))}
            {messages.map((m, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
                <div style={{ maxWidth: '85%', whiteSpace: 'pre-wrap', padding: '8px 10px', borderRadius: 10, background: m.role === 'user' ? '#d1fae5' : m.error ? '#fee2e2' : '#f3f4f6' }}>{m.content}</div>
              </div>
            ))}
            {busy && <div>…</div>}
            <div ref={end} />
          </div>
          <div style={{ display: 'flex', gap: 8, padding: 10, borderTop: '1px solid #e5e7eb' }}>
            <input value={text} maxLength={500} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send(text)} style={{ flex: 1, minWidth: 0, padding: 8, borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', color: '#111827' }} />
            <button type="button" disabled={busy} onClick={() => send(text)} style={{ ...green, borderRadius: 8, padding: '0 14px' }}>{sendLabel}</button>
          </div>
        </div>
      )}
      <button type="button" onClick={() => setOpen(!open)} style={{ ...green, position: 'fixed', right: 16, bottom: 20, zIndex: 4000, borderRadius: 30, padding: '14px 18px', boxShadow: '0 4px 16px rgba(0,0,0,.4)' }}>💬 {title}</button>
    </>,
    document.body
  );
}
