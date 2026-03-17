import { NextRequest, NextResponse } from "next/server";
import { writeFile, readFile, rm, mkdir } from "fs/promises";
import { join, extname } from "path";
import { tmpdir } from "os";
import { randomUUID } from "crypto";
import { execFile as execFileCb } from "child_process";
import { promisify } from "util";

const execFile = promisify(execFileCb);
const ELEVENLABS_API_URL = "https://api.elevenlabs.io/v1/speech-to-text";
const CHUNK_SECONDS = 300; // 5 minutes per chunk
const MAX_CONCURRENCY = 5;

export async function POST(request: NextRequest) {
  const workDir = join(tmpdir(), `transcribe-${randomUUID()}`);

  try {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "ELEVENLABS_API_KEY no está configurada en el servidor." },
        { status: 500 }
      );
    }

    const incomingForm = await request.formData();
    const audioFile = incomingForm.get("audio") as File | null;
    const languageCode = (incomingForm.get("language") as string) || undefined;

    if (!audioFile) {
      return NextResponse.json(
        { error: "No se proporcionó ningún archivo de audio." },
        { status: 400 }
      );
    }

    const maxSize = 2 * 1024 * 1024 * 1024;
    if (audioFile.size > maxSize) {
      return NextResponse.json(
        { error: "El archivo excede el límite de 2 GB." },
        { status: 400 }
      );
    }

    await mkdir(workDir, { recursive: true });

    const ext = extname(audioFile.name).toLowerCase() || ".m4a";
    const inputPath = join(workDir, `input${ext}`);
    const buffer = Buffer.from(await audioFile.arrayBuffer());
    await writeFile(inputPath, buffer);

    let chunks: { path: string; offset: number }[];
    try {
      chunks = await splitAudio(inputPath, ext, workDir);
    } catch {
      console.warn("ffmpeg split failed, falling back to single file");
      chunks = [{ path: inputPath, offset: 0 }];
    }

    console.log(`Processing ${chunks.length} chunk(s) in parallel...`);

    const chunkResults = await parallelMap(
      chunks,
      async (chunk) => {
        const data = await transcribeFile(chunk.path, ext, apiKey, languageCode);
        return { data, offset: chunk.offset };
      },
      MAX_CONCURRENCY
    );

    const merged = mergeResults(chunkResults);

    return NextResponse.json(merged);
  } catch (err: unknown) {
    console.error("Transcription error:", err);
    const message =
      err instanceof Error ? err.message : "Error desconocido en la transcripción.";
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// --- Audio splitting with ffmpeg ---

async function getAudioDuration(filePath: string): Promise<number> {
  const { stdout } = await execFile("ffprobe", [
    "-v", "quiet",
    "-show_entries", "format=duration",
    "-of", "csv=p=0",
    filePath,
  ]);
  return parseFloat(stdout.trim());
}

async function splitAudio(
  inputPath: string,
  ext: string,
  workDir: string
): Promise<{ path: string; offset: number }[]> {
  const duration = await getAudioDuration(inputPath);

  if (duration <= CHUNK_SECONDS * 1.2) {
    return [{ path: inputPath, offset: 0 }];
  }

  const numChunks = Math.ceil(duration / CHUNK_SECONDS);
  const chunkPromises: Promise<{ path: string; offset: number }>[] = [];

  for (let i = 0; i < numChunks; i++) {
    const startSec = i * CHUNK_SECONDS;
    const chunkPath = join(workDir, `chunk_${i}${ext}`);

    const promise = execFile("ffmpeg", [
      "-y",
      "-ss", startSec.toString(),
      "-t", CHUNK_SECONDS.toString(),
      "-i", inputPath,
      "-c", "copy",
      "-avoid_negative_ts", "1",
      chunkPath,
    ]).then(() => ({ path: chunkPath, offset: startSec }));

    chunkPromises.push(promise);
  }

  return Promise.all(chunkPromises);
}

// --- ElevenLabs API call ---

async function transcribeFile(
  filePath: string,
  ext: string,
  apiKey: string,
  languageCode?: string
): Promise<ElevenLabsResult> {
  const fileBuffer = await readFile(filePath);
  const blob = new Blob([fileBuffer]);

  const form = new FormData();
  form.append("model_id", "scribe_v2");
  form.append("file", blob, `audio${ext}`);
  form.append("timestamps_granularity", "word");
  form.append("tag_audio_events", "true");
  if (languageCode) form.append("language_code", languageCode);

  const response = await fetch(ELEVENLABS_API_URL, {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`ElevenLabs (${response.status}): ${errBody}`);
  }

  return response.json();
}

// --- Merge parallel results ---

type ElevenLabsResult = {
  text: string;
  language_code: string;
  language_probability: number;
  words: Word[];
};

function mergeResults(
  chunkResults: { data: ElevenLabsResult; offset: number }[]
) {
  chunkResults.sort((a, b) => a.offset - b.offset);

  let fullText = "";
  const allWords: Word[] = [];

  for (const { data, offset } of chunkResults) {
    if (fullText.length > 0 && !fullText.endsWith(" ")) fullText += " ";
    fullText += data.text;

    for (const w of data.words ?? []) {
      allWords.push({
        ...w,
        start: w.start + offset,
        end: w.end + offset,
      });
    }
  }

  return {
    text: fullText,
    language: chunkResults[0]?.data.language_code,
    languageProbability: chunkResults[0]?.data.language_probability,
    words: allWords,
    segments: buildSegments(allWords),
  };
}

// --- Concurrency-limited parallel map ---

async function parallelMap<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
  concurrency: number
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

// --- Segment building ---

type Word = { text: string; start: number; end: number; type: string; speaker_id?: string };
type Segment = { start: number; end: number; text: string; speaker_id?: string };

function buildSegments(words: Word[]): Segment[] {
  if (words.length === 0) return [];

  const segments: Segment[] = [];
  let current: Segment | null = null;
  const PAUSE_THRESHOLD = 1.5;

  for (const w of words) {
    if (w.type !== "word" && w.type !== "spacing") continue;
    if (!w.start && w.start !== 0) continue;

    const needsNew =
      !current ||
      w.start - current.end > PAUSE_THRESHOLD ||
      (w.speaker_id && w.speaker_id !== current.speaker_id);

    if (needsNew) {
      if (current) segments.push(current);
      current = { start: w.start, end: w.end, text: w.text.trim(), speaker_id: w.speaker_id };
    } else {
      current!.end = w.end;
      current!.text += w.text;
    }
  }

  if (current) segments.push(current);
  return segments;
}
