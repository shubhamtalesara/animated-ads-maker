"use client";
import { useState } from "react";
import { Button, ErrorNote, inputCls } from "@/components/ui";

export default function LoginPage() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mx-auto mt-24 max-w-sm space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr("");
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: pw }),
        });
        setBusy(false);
        if (!res.ok) return setErr("Wrong password");
        const next = new URLSearchParams(window.location.search).get("next") || "/";
        window.location.href = next.startsWith("/") ? next : "/";
      }}
    >
      <h1 className="text-xl font-semibold">Sign in</h1>
      <input type="password" className={inputCls} placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
      <ErrorNote>{err}</ErrorNote>
      <Button loading={busy} className="w-full">Sign in</Button>
    </form>
  );
}
