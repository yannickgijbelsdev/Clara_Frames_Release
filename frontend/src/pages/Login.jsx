import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import api, { API, apiErr } from "@/lib/api";
import NoxdockSignIn from "@/components/NoxdockSignIn";
import { useAuth } from "@/context/AuthContext";
import { AuthField, AuthShell, AuthSubmit, AuthTitle, CodeInput, TotpSetup, swap } from "@/components/shell/AuthShell";

export default function Login() {
  const nav = useNavigate();
  const { setUser } = useAuth();
  const [step, setStep] = useState("password"); // password | code | setup
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState("");
  const [setupInfo, setSetupInfo] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submitPassword = async (e) => {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { data } = await api.post("/auth/login", { email, password });
      if (data.mfa_required) { setTicket(data.mfa_ticket); setStep("code"); }
      else if (data.mfa_setup_required) { setSetupInfo(data); setStep("setup"); }
    } catch (e) { setError(apiErr(e.response?.data?.detail) || e.message); }
    setLoading(false);
  };

  const submitCode = async (e) => {
    e.preventDefault(); setError(""); setLoading(true);
    try {
      const { data } = await api.post("/auth/mfa/verify", { mfa_ticket: ticket, code });
      setUser(data); nav("/dashboard");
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

  const oops = error && <p data-testid="login-error" role="alert" className="text-sm text-rose-600">{error}</p>;
  const back = () => { setStep("password"); setCode(""); setError(""); };

  return (
    <AuthShell>
      {step === "password" && (
        <motion.div key="password" {...swap}>
          <AuthTitle text="Sign in to continue to Clara Frames.">Welcome back</AuthTitle>
          <form onSubmit={submitPassword} className="space-y-5">
            <AuthField id="email" label="Email" data-testid="login-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@studio.tv" />
            <AuthField id="password" label="Password" data-testid="login-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            {oops}
            <AuthSubmit data-testid="login-submit" loading={loading}>Sign in</AuthSubmit>
          </form>
          <NoxdockSignIn api={API} who="Admin or Koodh Support?" />
        </motion.div>
      )}

      {step === "code" && (
        <motion.div key="code" {...swap}>
          <button type="button" onClick={back} className="text-[13px] text-zinc-500 hover:text-zinc-900 mb-8 transition-colors">← Back</button>
          <AuthTitle text="Enter the 6-digit code from your authenticator app.">Two-step check</AuthTitle>
          <form onSubmit={submitCode} className="space-y-5">
            <CodeInput value={code} onChange={setCode} />
            {oops}
            <AuthSubmit data-testid="mfa-submit" loading={loading}>Verify</AuthSubmit>
          </form>
        </motion.div>
      )}

      {step === "setup" && setupInfo && (
        <motion.div key="setup" {...swap}>
          <AuthTitle text="Scan this QR code with your authenticator app, then enter a code to finish.">Set up two-step check</AuthTitle>
          <form onSubmit={submitSetup} className="space-y-5">
            <TotpSetup qr={setupInfo.qr} secret={setupInfo.secret} />
            <CodeInput value={code} onChange={setCode} />
            {oops}
            <AuthSubmit data-testid="mfa-submit" loading={loading}>Turn on and sign in</AuthSubmit>
          </form>
        </motion.div>
      )}
    </AuthShell>
  );
}
