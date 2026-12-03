"use client";
import { useState } from "react";
import { AssetTile, AssetUploader, useAssets, type Asset } from "@/components/AssetLibrary";
import { Card } from "@/components/ui";

const KINDS: { kind: Asset["kind"]; title: string }[] = [
  { kind: "character", title: "Characters" },
  { kind: "product", title: "Product packaging" },
  { kind: "reference", title: "Style references" },
  { kind: "music", title: "Music library" },
];

export default function LibraryPage() {
  const { assets, blob, reload } = useAssets();
  const [tab, setTab] = useState<Asset["kind"]>("character");
  const list = (assets ?? []).filter((a) => a.kind === tab);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Library</h1>
        <p className="text-sm text-zinc-400">
          Reference images keep characters and packaging consistent. They&apos;re sent to Higgsfield with every shot whose text
          mentions their name or keywords, or with every shot if you tick “every shot”.
        </p>
      </div>
      <div className="flex gap-1 rounded-lg border border-zinc-800 p-1 text-sm w-fit">
        {KINDS.map((k) => (
          <button key={k.kind} onClick={() => setTab(k.kind)} className={`rounded-md px-3 py-1 ${tab === k.kind ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`}>
            {k.title} {assets ? `(${assets.filter((a) => a.kind === k.kind).length})` : ""}
          </button>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <Card className="h-fit p-4">
          <h2 className="mb-3 font-medium">Add {KINDS.find((k) => k.kind === tab)?.title.toLowerCase()}</h2>
          <AssetUploader key={tab} kind={tab} blob={blob} onDone={reload} />
          {tab === "music" && (
            <p className="mt-4 text-xs leading-relaxed text-zinc-500">
              Tip: the classical compositions are public domain, but most recordings are not. Musopen.org and Wikimedia Commons
              offer recordings released into the public domain (e.g. Wagner&apos;s “Ride of the Valkyries”, Grieg&apos;s “In the Hall of the
              Mountain King”). Download them there and upload them here.
            </p>
          )}
        </Card>
        <div className={tab === "music" ? "grid gap-3 sm:grid-cols-2" : "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5"}>
          {list.map((a) => (
            <AssetTile key={a.id} a={a} editable onChanged={reload} />
          ))}
          {assets && !list.length && <div className="text-sm text-zinc-500">Nothing here yet.</div>}
        </div>
      </div>
    </div>
  );
}
