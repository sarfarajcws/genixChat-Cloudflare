import Logo from "../ui/Logo.jsx";
import Spinner from "../ui/Spinner.jsx";

export default function FullScreenLoader({ label = "Loading" }) {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-5 text-muted">
      <Logo compact />
      <Spinner size={20} className="text-accent" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
