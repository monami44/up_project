import { NextRequest, NextResponse } from "next/server";
import { writeFile, readdir, readFile } from "fs/promises";
import { join } from "path";
import { randomUUID } from "crypto";

const DOCS_DIR = join(process.cwd(), "data", "transcriptions");

export type SavedDoc = {
  id: string;
  title: string;
  fileName: string;
  language?: string;
  preview: string;
  createdAt: string;
};

type FullDoc = SavedDoc & {
  text: string;
  languageProbability?: number;
  segments?: { start: number; end: number; text: string; speaker_id?: string }[];
};

export async function GET() {
  try {
    const files = await readdir(DOCS_DIR);
    const jsonFiles = files.filter((f) => f.endsWith(".json")).sort().reverse();

    const docs: SavedDoc[] = [];

    for (const file of jsonFiles) {
      try {
        const raw = await readFile(join(DOCS_DIR, file), "utf-8");
        const doc: FullDoc = JSON.parse(raw);
        docs.push({
          id: doc.id,
          title: doc.title,
          fileName: doc.fileName,
          language: doc.language,
          preview: doc.text.slice(0, 120) + (doc.text.length > 120 ? "..." : ""),
          createdAt: doc.createdAt,
        });
      } catch {
        continue;
      }
    }

    docs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json(docs);
  } catch {
    return NextResponse.json([]);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const id = randomUUID();
    const now = new Date();

    const doc: FullDoc = {
      id,
      title: body.fileName?.replace(/\.[^.]+$/, "") || `Transcripción ${now.toLocaleDateString("es")}`,
      fileName: body.fileName || "audio",
      language: body.language,
      languageProbability: body.languageProbability,
      text: body.text,
      segments: body.segments,
      preview: "",
      createdAt: now.toISOString(),
    };

    const filename = `${now.toISOString().replace(/[:.]/g, "-")}_${id}.json`;
    await writeFile(join(DOCS_DIR, filename), JSON.stringify(doc, null, 2), "utf-8");

    return NextResponse.json({ id, title: doc.title, createdAt: doc.createdAt });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error al guardar.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
