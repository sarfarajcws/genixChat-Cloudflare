import { Link } from "react-router-dom";
import Logo from "../ui/Logo.jsx";
import UserMenu from "./UserMenu.jsx";

export default function AppHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link to="/" className="rounded-lg" aria-label="Genix Chat home">
          <Logo />
        </Link>
        <UserMenu />
      </div>
    </header>
  );
}
