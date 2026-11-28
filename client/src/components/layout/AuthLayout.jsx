import { LockIcon } from "../icons/Icons.jsx";
import Logo from "../ui/Logo.jsx";

/** Shared frame for the login and signup screens. */
export default function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_60%_60%_at_50%_0%,rgb(37_99_235/0.16),transparent)]"
      />
      <header className="relative px-5 pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-8">
        <Logo />
      </header>
      <main className="relative flex flex-1 items-start justify-center px-5 pt-10 pb-10 sm:items-center sm:pt-0">
        <div className="w-full max-w-[400px] animate-fade-in">
          <h1 className="text-[26px] font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-[15px] text-muted">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-6 text-center text-sm text-muted">{footer}</div>}
        </div>
      </main>
      <footer className="relative flex items-center justify-center gap-2 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-xs text-subtle">
        <LockIcon size={13} className="text-accent" />
        Private rooms. Messages live only in server memory — never stored.
      </footer>
    </div>
  );
}
