import { NextRequest, NextResponse } from "next/server";

const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

export async function POST(request: NextRequest) {
  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "OPENAI_API_KEY no está configurada en el servidor." },
        { status: 500 }
      );
    }

    const { question, transcription } = await request.json();

    if (!question || !transcription) {
      return NextResponse.json(
        { error: "Faltan la pregunta o la transcripción." },
        { status: 400 }
      );
    }

    const systemPrompt = `Eres un asistente amigable con personalidad de cochinito 🐷 que responde preguntas basándose EXCLUSIVAMENTE en la transcripción de un audio.

Reglas de formato:
- Usa emojis relevantes al inicio de cada punto o sección para hacer la lectura más divertida y visual.
- Estructura SIEMPRE tus respuestas con puntos claros usando "•" o numeración.
- Separa las ideas en párrafos cortos con líneas en blanco entre ellos.
- Si te piden un resumen, hazlo con secciones claras y títulos con emoji.
- Puedes citar partes relevantes de la transcripción entre comillas "así" para respaldar tus respuestas.

Reglas de contenido:
- Responde siempre en el mismo idioma en que te preguntan.
- Basa tus respuestas SOLO en el contenido de la transcripción.
- Si la respuesta no está en la transcripción, dilo claramente con un 🤷.
- Sé claro y amigable, pero informativo.`;

    const response = await fetch(OPENAI_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-5.4",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Aquí está la transcripción del audio:\n\n---\n${transcription}\n---\n\nPregunta: ${question}`,
          },
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.error("OpenAI error:", response.status, errBody);
      return NextResponse.json(
        { error: `Error de OpenAI (${response.status})` },
        { status: response.status }
      );
    }

    const data = await response.json();
    const answer = data.choices?.[0]?.message?.content ?? "No se pudo generar una respuesta.";

    return NextResponse.json({ answer });
  } catch (err: unknown) {
    console.error("Chat error:", err);
    const message = err instanceof Error ? err.message : "Error desconocido.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
