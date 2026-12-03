import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ad Studio — animated 9:16 ads",
  description: "Script → stills → voiceover → animation → finished vertical ad.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
          <nav className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
            <Link href="/" className="flex items-center gap-2 font-semibold">
              <span className="grid h-7 w-5 place-items-center rounded bg-gradient-to-b from-violet-500 to-fuchsia-500 text-[10px]">▶</span>
              Ad Studio
            </Link>
            <Link href="/" className="text-sm text-zinc-400 hover:text-white">Dashboard</Link>
            <Link href="/library" className="text-sm text-zinc-400 hover:text-white">Library</Link>
            <Link href="/new" className="ml-auto rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm font-medium hover:bg-violet-500">+ New ad</Link>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
