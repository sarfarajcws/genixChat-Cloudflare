import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AuthLayout from "../components/layout/AuthLayout.jsx";
import Button from "../components/ui/Button.jsx";
import TextField from "../components/ui/TextField.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { errorMessage } from "../utils/errors.js";

function validate({ username, password, confirmPassword }) {
  const e = {};
  const u = username.trim();
  if (!u) e.username = "Choose a username";
  else if (u.length < 3 || u.length > 24) e.username = "Use 3 to 24 characters";
  else if (!/^[A-Za-z0-9_]+$/.test(u)) e.username = "Use only letters, numbers and underscores";
  if (!password) e.password = "Choose a password";
  else if (password.length < 8) e.password = "Use at least 8 characters";
  else if (password.length > 128) e.password = "Use at most 128 characters";
  if (!confirmPassword) e.confirmPassword = "Confirm your password";
  else if (password && confirmPassword !== password) e.confirmPassword = "Passwords don't match";
  return e;
}

export default function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: "", password: "", confirmPassword: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const field = (key) => ({
    value: form[key],
    error: errors[key],
    onChange: (e) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      setErrors((x) => ({ ...x, [key]: undefined }));
    },
  });

  const onSubmit = async (e) => {
    e.preventDefault();
    const next = validate(form);
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length) return;

    setSubmitting(true);
    try {
      const username = form.username.trim();
      await signup({ ...form, username });
      navigate("/login", { replace: true, state: { justSignedUp: username } });
    } catch (err) {
      if (err.code === "USERNAME_TAKEN") setErrors({ username: errorMessage(err) });
      else if (err.fields && Object.keys(err.fields).length) setErrors(err.fields);
      else setFormError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Just a username and password. No email, no phone number."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-accent hover:underline">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <TextField
          label="Username"
          {...field("username")}
          hint="3–24 characters: letters, numbers, underscores. It can't be changed later."
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={24}
          autoFocus
        />
        <TextField label="Password" revealable {...field("password")} hint="At least 8 characters." autoComplete="new-password" />
        <TextField label="Confirm password" revealable {...field("confirmPassword")} autoComplete="new-password" />
        {formError && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger">
            {formError}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={submitting}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
