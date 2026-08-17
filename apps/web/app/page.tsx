import { STATUS_CYCLE } from '@status-cycle/contract';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6">
      <div>
        <p className="text-sm font-medium uppercase tracking-widest text-slate-400">Scaffold</p>
        <h1 className="mt-2 text-4xl font-semibold">Status Cycle App</h1>
      </div>
      <p className="text-slate-300">
        The workspace is up. Nothing is wired yet — no login, no live status, no controls. The
        status service is a separate process serving <code className="text-slate-100">/health</code>{' '}
        only.
      </p>
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
        <p className="text-sm text-slate-400">Cycle order, read from the shared contract package:</p>
        <p className="mt-2 font-mono text-slate-100">{STATUS_CYCLE.join(' → ')}</p>
      </div>
    </main>
  );
}
