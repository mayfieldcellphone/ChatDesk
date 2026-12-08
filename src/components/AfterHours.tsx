import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';

interface Settings {
  enabled: boolean;
  greeting: string;
  confirmation: string;
  alternative: string;
  hoursEnabled: boolean;
  hours: string;
  preview: string;
  activeNow: boolean;
  assistantMode: string;
  receptionistMode: string;
}

const input = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none';
const label = 'mb-1 block text-sm font-medium text-slate-700';
const primary = 'rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60';

/** After-hours appointments: outside opening hours, offer repairs strictly by appointment and collect details for a call-back. */
export default function AfterHoursSection() {
  const [data, setData] = useState<Settings | null>(null);
  const [form, setForm] = useState<Pick<Settings, 'enabled' | 'greeting' | 'confirmation' | 'alternative'> | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Settings>('/after-hours').then((d) => {
      setData(d);
      setForm({ enabled: d.enabled, greeting: d.greeting, confirmation: d.confirmation, alternative: d.alternative });
    });
  }, []);

  if (!data || !form) return null;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    try {
      const d = await api<Settings>('/after-hours', { method: 'PATCH', body: form });
      setData(d);
      setStatus({ ok: true, text: 'Saved' });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl bg-white p-6 shadow-sm">
      <div>
        <h2 className="font-semibold">After-hours appointments</h2>
        <p className="mt-1 text-sm text-slate-500">
          Outside opening hours, website chat, texts and the AI receptionist offer repairs strictly by appointment. They collect name, mobile, phone model,
          problem, suburb, preferred time (and a photo if they can), tag the conversation <b>after-hours-appointment</b> and notify you straight away. They never
          promise a time or a price, and never invite a walk-in: you confirm by calling back.
        </p>
      </div>
      <form onSubmit={save} className="space-y-4">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          Offer after-hours repairs by appointment only
        </label>
        {form.enabled && !data.hoursEnabled && (
          <p className="text-sm text-amber-700">Turn on Office hours above first: ChatBird needs them to know when you’re closed.</p>
        )}
        <div>
          <label className={label} htmlFor="ahgreet">Greeting when closed</label>
          <textarea id="ahgreet" rows={3} maxLength={500} className={input} value={form.greeting} onChange={(e) => setForm({ ...form, greeting: e.target.value })} />
          <p className="mt-1 text-xs text-slate-500">
            {'{business}'} is your business name and {'{hours}'} your opening hours ({data.hours || 'not set'}). Sent word for word as the first reply, and said when the AI receptionist answers.
          </p>
        </div>
        <div>
          <label className={label} htmlFor="ahconf">Confirmation once they’ve left their details</label>
          <textarea id="ahconf" rows={2} maxLength={500} className={input} value={form.confirmation} onChange={(e) => setForm({ ...form, confirmation: e.target.value })} />
          <p className="mt-1 text-xs text-slate-500">{'{name}'} is their first name and {'{number}'} the number you’ll call. Sent word for word.</p>
        </div>
        <div>
          <label className={label} htmlFor="ahalt">If they don’t want a callback, also offer</label>
          <input
            id="ahalt"
            className={input}
            maxLength={300}
            placeholder="e.g. WhatsApp us for a fast quote on 0431 618 100 (send your phone model and a photo)."
            value={form.alternative}
            onChange={(e) => setForm({ ...form, alternative: e.target.value })}
          />
          <p className="mt-1 text-xs text-slate-500">Given along with your normal opening hours. Leave empty to give just the hours.</p>
        </div>
        {form.enabled && data.receptionistMode === 'off' && (
          <p className="text-xs text-slate-500">Calls: the AI receptionist is off, so after-hours callers get voicemail. Turn it on below (AI receptionist) to offer appointments by phone too.</p>
        )}
        <div className="flex items-center gap-3">
          <button className={primary} disabled={busy}>
            Save
          </button>
          {status && <span className={`text-sm ${status.ok ? 'text-emerald-700' : 'text-red-700'}`}>{status.text}</span>}
          {data.enabled && data.activeNow && <span className="text-xs text-violet-700">On now: you’re closed</span>}
        </div>
      </form>
    </section>
  );
}
