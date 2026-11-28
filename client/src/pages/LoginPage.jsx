import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AuthLayout from "../components/layout/AuthLayout.jsx";
import { CheckIcon } from "../components/icons/Icons.jsx";
import Button from "../components/ui/Button.jsx";
import TextField from "../components/ui/TextField.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { errorMessage } from "../utils/errors.js";

export default function LoginPage() {
  const { login, notice, clearNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const justSignedUp = location.state?.justSignedUp;
  const [username, setUsername] = useState(justSignedUp ?? "");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    const next = {};
    if (!username.trim()) next.username = "Enter your username";
    if (!password) next.password = "Enter your password";
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length) return;

    setSubmitting(true);
    try {
      await login({ username: username.trim(), password });
      clearNotice();
      navigate(location.state?.from ?? "/", { replace: true });
    } catch (err) {
      setFormError(errorMessage(err));
      setPassword("");
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to get to your rooms."
      footer={
        <>
          New to Genix?{" "}
          <Link to="/signup" className="font-medium text-accent hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {notice && !justSignedUp && !formError && (
        <p role="status" className="mb-5 rounded-xl border border-warn/25 bg-warn/10 px-3 py-2.5 text-sm text-warn">
          {notice}
        </p>
      )}
      {justSignedUp && !formError && (
        <p role="status" className="mb-5 flex items-center gap-2 rounded-xl border border-online/25 bg-online/10 px-3 py-2.5 text-sm text-online">
          <CheckIcon size={16} />
          Account created. Log in to continue.
        </p>
      )}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <TextField
          label="Username"
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setErrors((x) => ({ ...x, username: undefined }));
          }}
          error={errors.username}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={!justSignedUp}
        />
        <TextField
          label="Password"
          revealable
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setErrors((x) => ({ ...x, password: undefined }));
          }}
          error={errors.password}
          autoComplete="current-password"
          autoFocus={Boolean(justSignedUp)}
        />
        {formError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={submitting}>
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}
