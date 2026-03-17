import { NextRequest, NextResponse } from "next/server";
import { readdir, readFile, unlink } from "fs/promises";
import { join } from "path";

const DOCS_DIR = join(process.cwd(), "data", "transcriptions");

async function findDocFile(id: string): Promise<string | null> {
  const files = await readdir(DOCS_DIR);
  const match = files.find((f) => f.includes(id) && f.endsWith(".json"));
  return match ? join(DOCS_DIR, match) : null;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const filePath = await findDocFile(id);
    if (!filePath) {
      return NextResponse.json({ error: "Documento no encontrado." }, { status: 404 });
    }

    const raw = await readFile(filePath, "utf-8");
    return NextResponse.json(JSON.parse(raw));
  } catch {
    return NextResponse.json({ error: "Error al leer documento." }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const filePath = await findDocFile(id);
    if (!filePath) {
      return NextResponse.json({ error: "Documento no encontrado." }, { status: 404 });
    }

    await unlink(filePath);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Error al eliminar documento." }, { status: 500 });
  }
}
