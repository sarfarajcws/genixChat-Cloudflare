import { useNavigate } from "react-router-dom";
import { AlertIcon } from "../components/icons/Icons.jsx";
import Button from "../components/ui/Button.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Logo from "../components/ui/Logo.jsx";

export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-10 px-6">
      <Logo />
      <EmptyState icon={<AlertIcon size={22} />} title="Page not found" action={<Button onClick={() => navigate("/")}>Go to your rooms</Button>}>
        This page doesn't exist.
      </EmptyState>
    </div>
  );
}
