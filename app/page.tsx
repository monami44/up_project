"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import ReactMarkdown from "react-markdown";

type TranscriptionResult = {
  text: string;
  language?: string;
  languageProbability?: number;
  segments?: { start: number; end: number; text: string; speaker_id?: string }[];
};

type SavedDoc = {
  id: string;
  title: string;
  fileName: string;
  language?: string;
  preview: string;
  createdAt: string;
};

const SUPPORTED_FORMATS = [
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/webm",
  "audio/ogg",
  "audio/flac",
  "audio/x-m4a",
  "video/mp4",
  "video/webm",
];

const LANGUAGES = [
  { code: "", label: "Detectar automáticamente" },
  { code: "es", label: "Español" },
  { code: "en", label: "Inglés" },
  { code: "fr", label: "Francés" },
  { code: "de", label: "Alemán" },
  { code: "pt", label: "Portugués" },
  { code: "it", label: "Italiano" },
  { code: "ja", label: "Japonés" },
  { code: "ko", label: "Coreano" },
  { code: "zh", label: "Chino" },
  { code: "ru", label: "Ruso" },
  { code: "ar", label: "Árabe" },
  { code: "hi", label: "Hindi" },
];

function playOink() {
  const ctx = new AudioContext();
  const now = ctx.currentTime;

  function oink(time: number, freq: number) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.6, time + 0.18);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.8, time + 0.25);

    lfo.type = "sine";
    lfo.frequency.setValueAtTime(30, time);
    lfoGain.gain.setValueAtTime(20, time);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.25, time);
    gain.gain.linearRampToValueAtTime(0.3, time + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.28);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(time);
    osc.stop(time + 0.3);
    lfo.start(time);
    lfo.stop(time + 0.3);
  }

  oink(now, 280);
  oink(now + 0.35, 310);
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatTimestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `hace ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `hace ${days}d`;
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState("");
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [result, setResult] = useState<TranscriptionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<"segments" | "plain">("segments");

  const [docs, setDocs] = useState<SavedDoc[]>([]);
  const [viewingDocId, setViewingDocId] = useState<string | null>(null);
  const [resultTitle, setResultTitle] = useState<string>("");

  const [chatMessages, setChatMessages] = useState<{ role: "user" | "assistant"; text: string }[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadDocs = useCallback(async () => {
    try {
      const res = await fetch("/api/docs");
      if (res.ok) setDocs(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    loadDocs();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loadDocs]);

  const handleFile = useCallback((f: File) => {
    setError(null);
    setResult(null);
    setViewingDocId(null);
    if (!SUPPORTED_FORMATS.includes(f.type) && !f.name.match(/\.(mp3|wav|m4a|ogg|flac|webm|mp4)$/i)) {
      setError("Formato no soportado. Usa MP3, WAV, M4A, OGG, FLAC o WebM.");
      return;
    }
    if (f.size > 2 * 1024 * 1024 * 1024) {
      setError("El archivo excede el límite de 2 GB.");
      return;
    }
    setFile(f);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const droppedFile = e.dataTransfer.files[0];
      if (droppedFile) handleFile(droppedFile);
    },
    [handleFile]
  );

  const startRecording = async () => {
    try {
      setError(null);
      setResult(null);
      setFile(null);
      setViewingDocId(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, { mimeType: "audio/webm" });
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const recordedFile = new File([blob], "grabacion.webm", { type: "audio/webm" });
        setFile(recordedFile);
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
        setRecordingTime(0);
      };

      mediaRecorder.start(1000);
      setIsRecording(true);
      setRecordingTime(0);
      timerRef.current = setInterval(() => setRecordingTime((t) => t + 1), 1000);
    } catch {
      setError("No se pudo acceder al micrófono. Verifica los permisos del navegador.");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const saveDoc = async (data: TranscriptionResult, fileName: string) => {
    try {
      await fetch("/api/docs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, fileName }),
      });
      loadDocs();
    } catch { /* ignore */ }
  };

  const transcribe = async () => {
    if (!file) return;
    setIsTranscribing(true);
    setError(null);
    setResult(null);
    setViewingDocId(null);

    try {
      const formData = new FormData();
      formData.append("audio", file);
      if (language) formData.append("language", language);

      const res = await fetch("/api/transcribe", { method: "POST", body: formData });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Error en la transcripción.");
        return;
      }

      setResult(data);
      setResultTitle(file.name.replace(/\.[^.]+$/, ""));
      playOink();
      saveDoc(data, file.name);
    } catch {
      setError("Error de conexión. Intenta de nuevo.");
    } finally {
      setIsTranscribing(false);
    }
  };

  const openDoc = async (id: string) => {
    try {
      const res = await fetch(`/api/docs/${id}`);
      if (!res.ok) return;
      const doc = await res.json();
      setResult({
        text: doc.text,
        language: doc.language,
        languageProbability: doc.languageProbability,
        segments: doc.segments,
      });
      setResultTitle(doc.title);
      setViewingDocId(id);
      setFile(null);
      setError(null);
      setViewMode("segments");
      setChatMessages([]);
      setChatInput("");
    } catch { /* ignore */ }
  };

  const deleteDoc = async (id: string) => {
    try {
      await fetch(`/api/docs/${id}`, { method: "DELETE" });
      if (viewingDocId === id) {
        setResult(null);
        setViewingDocId(null);
      }
      loadDocs();
    } catch { /* ignore */ }
  };

  const copyToClipboard = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadTranscription = () => {
    if (!result) return;
    const blob = new Blob([result.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${resultTitle || "transcripcion"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const askQuestion = async () => {
    if (!chatInput.trim() || !result) return;
    const question = chatInput.trim();
    setChatInput("");
    setChatMessages((prev) => [...prev, { role: "user", text: question }]);
    setIsAsking(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, transcription: result.text }),
      });
      const data = await res.json();
      const answer = res.ok ? data.answer : data.error || "Error al obtener respuesta.";
      setChatMessages((prev) => [...prev, { role: "assistant", text: answer }]);
    } catch {
      setChatMessages((prev) => [...prev, { role: "assistant", text: "Error de conexion." }]);
    } finally {
      setIsAsking(false);
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    }
  };

  const reset = () => {
    setFile(null);
    setResult(null);
    setError(null);
    setViewMode("segments");
    setViewingDocId(null);
    setChatMessages([]);
    setChatInput("");
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-pink-300/20 backdrop-blur-md bg-background/80 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-linear-to-br from-pink-400 to-rose-500 flex items-center justify-center">
            <span className="text-xl leading-none" role="img" aria-label="cochinito">&#x1F437;</span>
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Transcriptor</h1>
            <p className="text-xs text-foreground/50">Audio a texto con IA</p>
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-6 py-10">
        {/* Hero */}
        <section className="text-center mb-10">
          <h2 className="text-4xl sm:text-5xl font-bold tracking-tight mb-4">
            Convierte tu audio en{" "}
            <span className="bg-linear-to-r from-pink-400 to-rose-400 bg-clip-text text-transparent">
              texto preciso
            </span>
          </h2>
          <p className="text-foreground/60 text-lg max-w-2xl mx-auto">
            Sube un archivo de audio o graba directamente desde tu navegador.
            Tus transcripciones se guardan automaticamente.
          </p>
        </section>

        <div className="flex gap-8 flex-col lg:flex-row">
          {/* Left sidebar: docs list */}
          <aside className="lg:w-72 shrink-0 order-2 lg:order-1">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-foreground/70 flex items-center gap-1.5">
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                </svg>
                Documentos
              </h3>
              <span className="text-xs text-foreground/40">{docs.length}</span>
            </div>

            {docs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-foreground/10 p-6 text-center">
                <span className="text-3xl opacity-30">&#x1F437;</span>
                <p className="text-xs text-foreground/30 mt-2">
                  Tus transcripciones apareceran aqui
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[calc(100vh-300px)] overflow-y-auto pr-1">
                {docs.map((doc) => (
                  <div
                    key={doc.id}
                    onClick={() => openDoc(doc.id)}
                    className={`
                      group relative rounded-xl p-3 cursor-pointer transition-all duration-150
                      ${viewingDocId === doc.id
                        ? "bg-pink-500/10 border border-pink-400/30"
                        : "border border-foreground/5 hover:border-pink-400/20 hover:bg-foreground/2"
                      }
                    `}
                  >
                    <p className="text-sm font-medium truncate pr-6">{doc.title}</p>
                    <p className="text-xs text-foreground/40 mt-0.5 line-clamp-2">{doc.preview}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      {doc.language && (
                        <span className="text-[10px] uppercase text-pink-400/70 font-medium">{doc.language}</span>
                      )}
                      <span className="text-[10px] text-foreground/30">{timeAgo(doc.createdAt)}</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteDoc(doc.id);
                      }}
                      className="absolute top-2.5 right-2.5 w-6 h-6 rounded-md bg-foreground/0 group-hover:bg-foreground/10 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all hover:text-red-400"
                    >
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </aside>

          {/* Main content */}
          <div className="flex-1 min-w-0 order-1 lg:order-2">
            {/* Upload controls */}
            <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
              {/* Upload area */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`
                  relative rounded-2xl border-2 border-dashed p-5 text-center cursor-pointer
                  transition-all duration-200
                  ${isDragging
                    ? "border-pink-400 bg-pink-500/10 scale-[1.01]"
                    : "border-foreground/15 hover:border-pink-400/50 hover:bg-foreground/2"
                  }
                `}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,video/mp4,video/webm"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                  }}
                />
                <div className="flex flex-col items-center gap-2">
                  <div className="w-10 h-10 rounded-full bg-pink-500/10 flex items-center justify-center">
                    <svg className="w-5 h-5 text-pink-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                    </svg>
                  </div>
                  <p className="font-medium text-sm">
                    {file ? file.name : "Arrastra un audio"}
                  </p>
                  <p className="text-xs text-foreground/50">
                    {file
                      ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                      : "MP3, WAV, M4A, FLAC, WebM · max 2 GB"}
                  </p>
                </div>
                {file && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      reset();
                    }}
                    className="absolute top-2 right-2 w-6 h-6 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center transition-colors"
                  >
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>

              {/* Controls */}
              <div className="flex flex-col gap-3">
                <div className="flex gap-2 items-stretch">
                  {!isRecording ? (
                    <button
                      onClick={startRecording}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl bg-foreground/5 hover:bg-foreground/10 border border-foreground/10 transition-all duration-200 text-sm"
                    >
                      <div className="w-3 h-3 rounded-full bg-red-500" />
                      Grabar
                    </button>
                  ) : (
                    <button
                      onClick={stopRecording}
                      className="flex items-center gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 transition-all text-sm"
                    >
                      <div className="w-3 h-3 rounded-sm bg-red-500 animate-pulse" />
                      {formatDuration(recordingTime)}
                    </button>
                  )}
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-foreground/5 border border-foreground/10 text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-pink-500/40 transition-all appearance-none"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>{l.label}</option>
                    ))}
                  </select>
                </div>

                <button
                  onClick={transcribe}
                  disabled={!file || isTranscribing}
                  className={`
                    w-full py-2.5 rounded-xl font-semibold text-white transition-all duration-200
                    ${file && !isTranscribing
                      ? "bg-linear-to-r from-pink-500 to-rose-500 hover:from-pink-400 hover:to-rose-400 shadow-lg shadow-pink-500/20 hover:shadow-pink-500/30 hover:scale-[1.01]"
                      : "bg-foreground/10 text-foreground/30 cursor-not-allowed"
                    }
                  `}
                >
                  {isTranscribing ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                      Transcribiendo...
                    </span>
                  ) : (
                    "Transcribir"
                  )}
                </button>
              </div>

              {error && (
                <div className="sm:col-span-2 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
                  {error}
                </div>
              )}
            </div>

            {/* Transcription + Chat side by side */}
            {result ? (
              <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1fr]">
                {/* LEFT: Transcription */}
                <div className="flex flex-col min-w-0">
                  {/* Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-lg shrink-0">&#x1F437;</span>
                      <h3 className="text-sm font-semibold truncate">{resultTitle || "Transcripcion"}</h3>
                      {result.language && (
                        <span className="px-2 py-0.5 text-[10px] rounded-md bg-pink-500/10 text-pink-400 uppercase font-medium shrink-0">
                          {result.language}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="flex rounded-lg bg-foreground/5 p-0.5">
                        <button
                          onClick={() => setViewMode("segments")}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium transition-all ${
                            viewMode === "segments"
                              ? "bg-pink-500 text-white shadow-sm"
                              : "text-foreground/50 hover:text-foreground/80"
                          }`}
                        >
                          Tiempos
                        </button>
                        <button
                          onClick={() => setViewMode("plain")}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium transition-all ${
                            viewMode === "plain"
                              ? "bg-pink-500 text-white shadow-sm"
                              : "text-foreground/50 hover:text-foreground/80"
                          }`}
                        >
                          Texto
                        </button>
                      </div>
                      <button
                        onClick={copyToClipboard}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-foreground/5 hover:bg-foreground/10 transition-colors"
                      >
                        {copied ? (
                          <svg className="w-3 h-3 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        ) : (
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        )}
                        {copied ? "OK" : "Copiar"}
                      </button>
                      <button
                        onClick={downloadTranscription}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-foreground/5 hover:bg-foreground/10 transition-colors"
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        .txt
                      </button>
                    </div>
                  </div>

                  {/* Transcript content */}
                  <div className="rounded-2xl border border-foreground/10 bg-surface overflow-hidden max-h-[calc(100vh-280px)] overflow-y-auto flex-1">
                    {viewMode === "segments" && result.segments && result.segments.length > 0 ? (
                      <div className="divide-y divide-foreground/5">
                        {result.segments.map((seg, i) => (
                          <div key={i} className="flex gap-0 hover:bg-pink-500/3 transition-colors">
                            <div className="w-[72px] shrink-0 py-3 pl-4 pr-1">
                              <span className="inline-block px-1.5 py-0.5 rounded-md bg-pink-500/10 text-pink-400 font-mono text-[11px]">
                                {formatTimestamp(seg.start)}
                              </span>
                            </div>
                            <div className="flex-1 py-3 pr-4 border-l border-foreground/5 pl-3">
                              <p className="text-[14px] leading-6 text-foreground/85">
                                {seg.text.trim()}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-5">
                        <p className="text-[14px] leading-7 text-foreground/85 whitespace-pre-wrap">
                          {result.text}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* RIGHT: Chat */}
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-lg">&#x1F4AC;</span>
                    <h3 className="text-sm font-semibold text-foreground/70">Preguntale al audio</h3>
                  </div>

                  <div className="rounded-2xl border border-foreground/10 bg-surface flex-1 flex flex-col max-h-[calc(100vh-280px)] overflow-hidden">
                    {/* Messages */}
                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                      {chatMessages.length === 0 && !isAsking && (
                        <div className="flex flex-col items-center justify-center h-full text-foreground/25 gap-3 py-12">
                          <span className="text-5xl">&#x1F437;</span>
                          <p className="text-sm text-center px-4">
                            Preguntame lo que quieras sobre el audio
                          </p>
                          <div className="flex flex-wrap gap-2 justify-center mt-2">
                            {["Hazme un resumen", "De que se habla?", "Puntos clave"].map((q) => (
                              <button
                                key={q}
                                onClick={() => { setChatInput(q); }}
                                className="px-3 py-1.5 rounded-full text-xs bg-pink-500/10 text-pink-500 hover:bg-pink-500/20 transition-colors"
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {chatMessages.map((msg, i) => (
                        <div
                          key={i}
                          className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[90%] px-4 py-3 rounded-2xl text-sm leading-relaxed ${
                              msg.role === "user"
                                ? "bg-pink-500 text-white rounded-br-md"
                                : "bg-foreground/5 border border-foreground/10 text-foreground/85 rounded-bl-md"
                            }`}
                          >
                            {msg.role === "assistant" ? (
                              <div className="prose-chat">
                                <ReactMarkdown>{msg.text}</ReactMarkdown>
                              </div>
                            ) : (
                              <p className="whitespace-pre-wrap">{msg.text}</p>
                            )}
                          </div>
                        </div>
                      ))}
                      {isAsking && (
                        <div className="flex justify-start">
                          <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-foreground/5 border border-foreground/10">
                            <div className="flex gap-1.5">
                              <span className="w-2 h-2 bg-pink-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
                              <span className="w-2 h-2 bg-pink-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
                              <span className="w-2 h-2 bg-pink-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
                            </div>
                          </div>
                        </div>
                      )}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Input */}
                    <div className="border-t border-foreground/10 p-3 flex gap-2">
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            askQuestion();
                          }
                        }}
                        placeholder="Escribe tu pregunta..."
                        disabled={isAsking}
                        className="flex-1 px-4 py-2.5 rounded-xl bg-foreground/5 border border-foreground/10 text-sm text-foreground placeholder:text-foreground/30 focus:outline-none focus:ring-2 focus:ring-pink-500/40 transition-all disabled:opacity-50"
                      />
                      <button
                        onClick={askQuestion}
                        disabled={!chatInput.trim() || isAsking}
                        className={`px-4 py-2.5 rounded-xl font-medium text-sm transition-all ${
                          chatInput.trim() && !isAsking
                            ? "bg-pink-500 text-white hover:bg-pink-400 shadow-sm"
                            : "bg-foreground/10 text-foreground/30 cursor-not-allowed"
                        }`}
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : !isTranscribing ? (
              <div className="mt-16 flex flex-col items-center justify-center text-foreground/25 gap-3">
                <span className="text-6xl opacity-40">&#x1F437;</span>
                <p className="text-sm">Sube un audio y la transcripcion aparecera aqui</p>
              </div>
            ) : null}
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-foreground/5 py-6">
        <p className="text-center text-xs text-foreground/30">
          Transcriptor · Powered by ElevenLabs Scribe
        </p>
      </footer>
    </div>
  );
}
