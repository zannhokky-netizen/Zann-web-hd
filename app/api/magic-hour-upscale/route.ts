import { NextResponse } from "next/server";

export const runtime = "nodejs";

type JsonRecord = Record<string, unknown>;

function safeJsonParse(text: string): { ok: true; data: unknown } | { ok: false } {
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function extractResultUrl(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as JsonRecord;

  const directKeys = [
    "resultUrl",
    "result_url",
    "output_url",
    "download_url",
    "url",
    "image_url",
  ];
  for (const key of directKeys) {
    const val = obj[key];
    if (typeof val === "string" && /^https?:\/\//i.test(val)) return val;
  }

  if (Array.isArray(obj.downloads) && obj.downloads.length > 0) {
    const first = obj.downloads[0] as JsonRecord;
    if (typeof first?.url === "string") return first.url;
  }

  if (obj.data && typeof obj.data === "object") {
    const nested = extractResultUrl(obj.data);
    if (nested) return nested;
  }

  return null;
}

function extractJobId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as JsonRecord;
  for (const key of ["id", "job_id", "render_id", "task_id"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  if (obj.data && typeof obj.data === "object") {
    return extractJobId(obj.data);
  }
  return null;
}

async function pollJobIfNeeded(
  baseUrl: string,
  apiKey: string,
  jobId: string
): Promise<string | null> {
  const origin = new URL(baseUrl).origin;
  const candidates = [
    `${origin}/v1/image-projects/${encodeURIComponent(jobId)}`,
    `${origin}/v1/ai-image-upscaler/${encodeURIComponent(jobId)}`,
  ];

  for (let attempt = 0; attempt < 8; attempt++) {
    await new Promise((r) => setTimeout(r, 1800));
    for (const endpoint of candidates) {
      try {
        const res = await fetch(endpoint, {
          headers: { Authorization: `Bearer ${apiKey}` },
          cache: "no-store",
        });
        const raw = await res.text();
        const parsed = safeJsonParse(raw);
        if (!res.ok || !parsed.ok) continue;

        const url = extractResultUrl(parsed.data);
        if (url) return url;

        const status = String(
          (parsed.data as JsonRecord)?.status || ""
        ).toLowerCase();
        if (status === "failed" || status === "error" || status === "canceled") {
          return null;
        }
      } catch {
        // lanjut coba
      }
    }
  }
  return null;
}

export async function GET() {
  const hasKey = Boolean(process.env.MAGIC_HOUR_API_KEY?.trim());
  const hasUrl = Boolean(process.env.MAGIC_HOUR_UPSCALER_URL?.trim());
  return NextResponse.json({
    ok: hasKey && hasUrl,
    configured: {
      MAGIC_HOUR_API_KEY: hasKey,
      MAGIC_HOUR_UPSCALER_URL: hasUrl,
    },
  });
}

export async function POST(req: Request) {
  try {
    const apiKey = process.env.MAGIC_HOUR_API_KEY?.trim();
    const upscalerUrl = process.env.MAGIC_HOUR_UPSCALER_URL?.trim();

    if (!apiKey || !upscalerUrl) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "MAGIC_HOUR_API_KEY atau MAGIC_HOUR_UPSCALER_URL belum diatur di Vercel.",
        },
        { status: 503 }
      );
    }

    const contentType = req.headers.get("content-type") || "";
    const input: JsonRecord = {};

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      form.forEach((v, k) => {
        if (typeof v === "string") input[k] = v;
      });
    } else {
      const rawBody = await req.text();
      if (rawBody.trim()) {
        const parsedReq = safeJsonParse(rawBody);
        if (
          !parsedReq.ok ||
          typeof parsedReq.data !== "object" ||
          !parsedReq.data
        ) {
          return NextResponse.json(
            { ok: false, error: "Payload ke proxy bukan JSON valid." },
            { status: 400 }
          );
        }
        Object.assign(input, parsedReq.data as JsonRecord);
      }
    }

    const imageUrl = String(
      input.image_file_path || input.imageUrl || input.image_url || ""
    ).trim();

    if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Magic Hour API membutuhkan URL gambar publik (https://...). File lokal/data URL tidak bisa langsung dikirim ke endpoint upscaler.",
        },
        { status: 400 }
      );
    }

    const resolutionMap: Record<string, number> = {
      "2K": 2,
      "4K": 4,
      "8K": 4,
    };
    const scaleFactor =
      Number(input.scale_factor) ||
      resolutionMap[String(input.resolution || "2K")] ||
      2;

    const payload = {
      name: String(input.name || "ZannHD Upscale"),
      scale_factor: scaleFactor,
      assets: {
        image_file_path: imageUrl,
      },
    };

    const upstream = await fetch(upscalerUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const rawUpstream = await upstream.text();
    const parsedUpstream = safeJsonParse(rawUpstream);
    const upstreamData = parsedUpstream.ok
      ? parsedUpstream.data
      : { raw: rawUpstream.slice(0, 400) };

    if (!upstream.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: `Magic Hour error (${upstream.status})`,
          detail: upstreamData,
        },
        { status: upstream.status }
      );
    }

    let resultUrl = extractResultUrl(upstreamData);
    const jobId = extractJobId(upstreamData);

    if (!resultUrl && jobId) {
      resultUrl = await pollJobIfNeeded(upscalerUrl, apiKey, jobId);
    }

    return NextResponse.json({
      ok: true,
      resultUrl,
      jobId,
      raw: upstreamData,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Kesalahan internal proxy.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
