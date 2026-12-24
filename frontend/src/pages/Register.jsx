import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { motion } from "framer-motion";
import api, { apiErr } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { AuthField, AuthShell, AuthSubmit, AuthTitle, CodeInput, TotpSetup, swap } from "@/components/shell/AuthShell";

export default function Register() {
  const nav = useNavigate();
  const { setUser } = useAuth();
  const [step, setStep] = useState("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submitForm = async (e) => {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { data } = await api.post("/auth/register", { name, email, password });
      setInfo(data); setStep("setup");
    } catch (e) { setError(apiErr(e.response?.data?.detail) || e.message); }
    setLoading(false);
  };

  const submitSetup = async (e) => {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { data } = await api.post("/auth/mfa/setup-verify", { email, password, code });
      setUser(data); nav("/dashboard");
    } catch (e) { setError(apiErr(e.response?.data?.detail) || e.message); }
    setLoading(false);
  };

  const oops = error && <p data-testid="reg-error" role="alert" className="text-sm text-rose-600">{error}</p>;

  return (
    <AuthShell>
      {step === "form" && (
        <motion.div key="form" {...swap}>
          <AuthTitle text="Secured with a code from your authenticator app.">Create account</AuthTitle>
          <form onSubmit={submitForm} className="space-y-5">
            <AuthField id="name" label="Name" data-testid="reg-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <AuthField id="email" label="Email" data-testid="reg-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@studio.tv" />
            <AuthField id="password" label="Password" data-testid="reg-password" type="password" autoComplete="new-password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" />
            {oops}
            <AuthSubmit data-testid="reg-submit" loading={loading}>Continue</AuthSubmit>
            <p className="text-sm text-zinc-500 text-center">Have an account? <Link to="/login" className="text-brand-600 font-medium">Sign in</Link></p>
          </form>
        </motion.div>
      )}

      {step === "setup" && info && (
        <motion.div key="setup" {...swap}>
          <AuthTitle text="Scan this QR code with your authenticator app, then enter a code to finish.">Set up two-step check</AuthTitle>
          <form onSubmit={submitSetup} className="space-y-5">
            <TotpSetup qr={info.qr} secret={info.secret} />
            <CodeInput value={code} onChange={setCode} />
            {oops}
            <AuthSubmit data-testid="mfa-submit" loading={loading}>Turn on and finish</AuthSubmit>
          </form>
        </motion.div>
      )}
    </AuthShell>
  );
}
